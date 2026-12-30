"use strict";
// Smart Comms (MOD-64) — corporate WhatsApp-style messaging (PRD §11.5).
module.exports = {
  MODULE: "MOD-64",
  GROUP_CREATED: "comms.channel_created",
  MESSAGE_POSTED: "comms.message_posted",
  EXPORTED: "comms.certified_export",
  // Somebody read what a message said before it was edited or deleted (15800).
  HISTORY_READ: "comms.message_history_read",
  // 1:1 voice calls (PR-1). CALL_STARTED at dial, CALL_ENDED when the call
  // reaches ENDED, CALL_CLOSED for the other terminal states (NO_ANSWER,
  // CANCELLED, DECLINED, BUSY, FAILED) — closed, not ended, because no call
  // existed to end.
  CALL_STARTED: "comms.call_started",
  CALL_ENDED: "comms.call_ended",
  CALL_CLOSED: "comms.call_closed",
  // The caller turned recording on during the call (G0, 16520). The choice made
  // while it rings is on the row the two events above carry.
  CALL_RECORDING_ON: "comms.call_recording_on",
  // Group calls (G2, 16530) start and end with the three events above; these are
  // what happens to the people on one.
  CALL_PERSON_ADDED: "comms.call_person_added",
  CALL_PERSON_REMOVED: "comms.call_person_removed",
  CALL_HOST_CHANGED: "comms.call_host_changed",
  // PR-2 — the record half. Three things happen to a call after it ends, and
  // each one is an event because each one is something a person may need to
  // find later: the transcript was produced from the vaulted bytes,
  // transcription failed (the failure the ops alert rides on), and a draft
  // landed in the caller's hands / was sent by them.
  CALL_TRANSCRIBED: "comms.call_transcribed",
  CALL_TRANSCRIPTION_FAILED: "comms.call_transcription_failed",
  CALL_SUMMARY_DRAFTED: "comms.call_summary_drafted",
  CALL_SUMMARY_SENT: "comms.call_summary_sent",
  // PR-6 (audit G3): an admin erased one person's call records.
  CALL_RECORDS_ERASED: "comms.call_records_erased",
};
