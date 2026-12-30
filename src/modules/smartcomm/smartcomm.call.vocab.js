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

/** How a call ended. `disconnected` is a lost connection: a device said so, or
 *  neither was heard from. `hold_timeout` is five minutes on hold. */
const END_REASONS = [
  "hangup", "declined", "cancelled", "no_answer", "busy", "max_duration", "ice_failed", "disconnected", "hold_timeout",
];

/** Who produced a transcript row. Groq and Gemini transcribe the stored audio;
 *  browser-live is the retired in-call capture, kept so old calls render. */
const TRANSCRIPT_PROVIDERS = ["groq", "gemini", "browser-live"];
const CERTIFIED_PROVIDERS = ["groq", "gemini"];

/** What a summary draft is worth (the UI label). */
const SUMMARY_PROVENANCES = ["groq", "gemini", "browser-live", "transcript-only"];

/** SENDING exists only inside the send transaction (audit B7). */
const DRAFT_STATUSES = ["PENDING_REVIEW", "SENDING", "SENT", "DISCARDED"];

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
 *  first that shows and obeys recording turned on during a call (16520). */
const APP_LEVELS = Object.freeze({ recordingChoice: 1 });

/** Certified rows come from a provider that heard the stored audio, and only those. */
function isValidTranscriptRow({ provider, certified }) {
  if (!TRANSCRIPT_PROVIDERS.includes(provider)) return false;
  return certified === CERTIFIED_PROVIDERS.includes(provider);
}

module.exports = {
  END_REASONS,
  TRANSCRIPT_PROVIDERS,
  CERTIFIED_PROVIDERS,
  SUMMARY_PROVENANCES,
  DRAFT_STATUSES,
  PART_MAX_SECONDS,
  CALL_SCREENS,
  CALL_SETTING_KEYS,
  APP_LEVELS,
  isValidTranscriptRow,
};
