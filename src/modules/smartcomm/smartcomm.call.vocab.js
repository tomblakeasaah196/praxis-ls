/**
 * Closed vocabularies for call rows that no longer have a CHECK behind them.
 *
 * Migration 14040 dropped the CHECKs on comms_call.end_reason,
 * comms_call_transcript.provider (and the certified/provider pairing) and
 * comms_call_summary.provenance; 14050 dropped comms_call_summary.draft_status
 * and comms_call_recording.duration_seconds. An existing table may not gain or
 * widen a constraint (tests/unit/migration-constraint-ordering.test.js), so the
 * repo enforces these sets on every write instead.
 */
"use strict";

const { groupCall } = require("@praxis/shared");

/** How a call ended. `disconnected` is a lost connection: a device said so, or
 *  neither was heard from. `hold_timeout` is five minutes on hold. The last four
 *  came with group calls (16530): `became_group` is a one-to-one call that went
 *  on as one, `call_server` a group whose call server went away. */
const END_REASONS = [
  "hangup", "declined", "cancelled", "no_answer", "busy", "max_duration", "ice_failed", "disconnected", "hold_timeout",
  "ended_by_host", "everyone_left", "call_server", "became_group",
];

/** What a call is made of (comms_call.kind, 16530). */
const isGroup = (call) => !!call && call.kind === "GROUP";
/** One of the two people of this one-to-one call. */
const isDirectOf = (call, userId) => !!call && !isGroup(call) && (call.caller_id === userId || call.callee_id === userId);
const isLive = (call) => !!call && (call.status === "RINGING" || call.status === "IN_CALL");

/** For the two daily checks: a call that is still ringing when it cannot be. Two
 *  people ring for a minute; a group may wait for its second person for ten. */
const RINGS_TOO_LONG_SQL = "status = 'RINGING' AND started_at < now() - CASE WHEN kind = 'GROUP' THEN interval '11 minutes' ELSE interval '90 seconds' END";

/** The conversations a group call may start from: colleagues only. A list of who
 *  may, so a kind added later is refused until somebody thinks about it. A
 *  conversation with no kind is a department's (comms_group's own default). */
const GROUP_CALL_CHATS = ["DEPARTMENT", "PROJECT", "DOSSIER"];

/** Who produced a transcript row. Groq and Gemini transcribe the stored audio;
 *  browser-live is the retired in-call capture, kept so old calls render. */
const TRANSCRIPT_PROVIDERS = ["groq", "gemini", "browser-live"];
const CERTIFIED_PROVIDERS = ["groq", "gemini"];

/** What a summary draft is worth (the UI label). */
const SUMMARY_PROVENANCES = ["groq", "gemini", "browser-live", "transcript-only"];

/** SENDING exists only inside the send transaction (audit B7). KEPT is the
 *  summary of a call that grew from two people's own (16540): on the call's
 *  record and nowhere else, final, with nobody to send it. */
const DRAFT_STATUSES = ["PENDING_REVIEW", "SENDING", "SENT", "DISCARDED", "KEPT"];

/** Whose microphone a part or a line is: one of the two of a one-to-one call,
 *  or in a group the person's seat. 16540 dropped the CHECKs behind it. */
const SIDE_RE = /^(caller|callee|p[1-9][0-9]?)$/;
const isSide = (side) => typeof side === "string" && SIDE_RE.test(side);

/** A person's recording is at most this many parts for each time they come in. */
const PARTS_PER_STAY = 60;
/** The part numbers that belong to one stay in a group: part 3 of the second is
 *  103, so a late piece of the first can never take the place of another. */
const STAY_NUMBERS = 100;

/** A recorded part's longest legal length: 120 s parts, plus slack for a tab
 *  whose timer was throttled in the background (audit B11). */
const PART_MAX_SECONDS = 125;

/** The call screen's designs, the default first (`comms.call_screen`). */
const CALL_SCREENS = ["route", "portrait"];

/** The company's call settings, all in the `comms` section. A call reads them
 *  on LIVE only, so the settings service keeps them there in both modes. */
const CALL_SETTING_KEYS = ["call_recording", "call_noise_suppression", "call_privacy", "call_screen"];

/** How new an open page is, as each app says it with its dial, its answer and
 *  its beats (`app`); a page that says nothing is 0. `recordingChoice` is the
 *  first that shows and obeys recording turned on during a call (16520),
 *  `groupCalls` the first that knows a call can have more than two people and
 *  records its own person there: an older page is never given one, because it
 *  could not answer (16530), or its person's words would be missing (16540).
 *  `screen` is the first that draws a screen somebody shares in a group (G5),
 *  `screenOfTwo` the first that does in a call of two. */
const APP_LEVELS = Object.freeze({ recordingChoice: 1, groupCalls: groupCall.APP_LEVEL, screen: 4, screenOfTwo: 5 });

/** Certified rows come from a provider that heard the stored audio, and only those. */
function isValidTranscriptRow({ provider, certified }) {
  if (!TRANSCRIPT_PROVIDERS.includes(provider)) return false;
  return certified === CERTIFIED_PROVIDERS.includes(provider);
}

module.exports = {
  END_REASONS,
  isGroup,
  isDirectOf,
  isLive,
  RINGS_TOO_LONG_SQL,
  GROUP_CALL_CHATS,
  TRANSCRIPT_PROVIDERS,
  CERTIFIED_PROVIDERS,
  SUMMARY_PROVENANCES,
  DRAFT_STATUSES,
  isSide,
  PARTS_PER_STAY,
  STAY_NUMBERS,
  PART_MAX_SECONDS,
  CALL_SCREENS,
  CALL_SETTING_KEYS,
  APP_LEVELS,
  isValidTranscriptRow,
};
