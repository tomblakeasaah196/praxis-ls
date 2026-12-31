"use strict";
const service = require("./smartcomm.service");
const validator = require("./smartcomm.validator");
const { z } = require("zod");
const pipeline = require("./smartcomm.call.pipeline.service");
const calls = require("./smartcomm.call.service");
const people = require("./smartcomm.people");
const { AppError } = require("../../utils/errors");
// Chat and Calls are live in both modes. The assistant hands every manifest the
// client of the mode the person is in, so each comms tool moves it to live for
// its own work and back (smartcomm.env.js). Without this, a person in TEST asked
// the assistant about "my unread messages" and was answered from an empty schema.
const { onLive } = require("./smartcomm.env");
const { APP_LEVELS } = require("./smartcomm.call.vocab");
const { asks, idFrom, word } = require("../../services/ai/read-facts");

/**
 * The HTTP routes for calls sit behind the `calls` feature and the records
 * behind `call_recording`; the assistant's reads must too (audit C10), or
 * switching recording off would not stop the AI quoting a transcript.
 */
async function requireFeature(client, key) {
  const { rows } = await client.query("SELECT state FROM feature_state WHERE feature_key = $1", [key]);
  if (!rows[0] || rows[0].state !== "on") {
    throw new AppError("FEATURE_DISABLED", "This feature is switched off for your company", 403);
  }
}
module.exports = {
  entity: "comms_group", module_key: "MOD-64T", screens: [],
  reads: [
    { key: "list_comms_channels", service: (c, p, caller) => onLive(c, (lc) => service.listChannels(lc, caller, p)), permission: { module: "MOD-64T", action: "view" }, describe: "Channels the user belongs to (with unread counts), newest activity first, 50 at a time. `q` finds a channel by its name or the other person's name; `after` is the last row's list_cursor, for the next 50." },
    { key: "comms_unread", service: (c, p, caller) => onLive(c, (lc) => service.unread(lc, caller)), permission: { module: "MOD-64T", action: "view" }, describe: "Per-channel unread counts for the user." },
    { key: "comms_person_card", service: (c, p, caller) => onLive(c, (lc) => people.personCard(lc, { userId: p.user_id, viewerId: (caller && caller.user_id) || null })), schema: asks({ user_id: idFrom("list_comms_channels") }), permission: { module: "MOD-64T", action: "view" }, describe: "One colleague's person card by login (`user_id`, the `partner_user_id` of their conversation in list_comms_channels): post, department and branch, manager, WORK email and phones, place of work, time zone and working hours, start date, whether they are away on approved leave or a mission and until when (never the leave type), last seen, and the groups and photos the user shares with them." },
    // Not a tool: Clean Up and Send (POST /channels/:id/clean-up). It corrects a
    // person's own typing; what the assistant writes needs no second model.
    { key: "search_comms", service: (c, p, caller) => onLive(c, (lc) => service.search(lc, { actor: caller, term: p.q })), schema: asks({ q: word("What to search for, two letters or more") }), permission: { module: "MOD-64T", action: "view" }, describe: "Search messages across the user's channels." },
    // The call record half (PR-2), READ-ONLY on purpose. The assistant may read
    // a call it is a participant of — the same rule the screen enforces — and it
    // carries its PROVENANCE and its missing minutes with it, because "the
    // transcript says" means less when part of the call was not transcribed.
    { key: "list_comms_calls", service: (c, p, caller) => onLive(c, async (lc) => { await requireFeature(lc, "calls"); return calls.listCalls(lc, caller, { app: APP_LEVELS.groupCalls }); }), permission: { module: "MOD-64V", action: "view" }, describe: "The user's own calls, newest first: one-to-one calls (kind DIRECT) with the other person, and group calls (kind GROUP) with everybody on them in `people`; duration, outcome, transcription state and summary status (call ids for the two reads below). A group call that was recorded has a transcript like any other, with each person under their own name." },
    { key: "comms_call_transcript", service: (c, p, caller) => onLive(c, async (lc) => { await requireFeature(lc, "call_recording"); return pipeline.getTranscript(lc, { callId: p.call_id, actor: caller }); }), schema: asks({ call_id: idFrom("list_comms_calls") }), permission: { module: "MOD-64V", action: "view" }, describe: "The attributed transcript of one of the user's own calls, with its state, provenance, each recorded part's status and the minutes that could not be transcribed (participants only)." },
    // Not tools: the ringing read (GET /calls/ringing) and the test ring are
    // this device's plumbing (PR-4), with nothing for an assistant to act on.
    // Nor are PR-6's capability and processing reads (what the screen may
    // offer, which vendors are configured) or the caller's recording choice
    // (POST /calls/:id/record): the assistant neither makes nor answers calls,
    // so it has no say in whether one is recorded. The admin erasure (POST
    // /calls/erase-user) is deliberately NOT a write here — an irreversible,
    // audited deletion is a person's decision on the settings screen. The
    // company's call screen (PUT /calls/screen) is chosen there too, by looking
    // at the two.
    // PR-7's Test calls routes (/diagnostics/runs…) are not tools either: a
    // run needs the person's own device (the ring, the microphone, the
    // relay) and spends provider credit under a 3-a-day cap, and the Test
    // right is granted to people, not to the assistant.
    // The media beat (POST /calls/:id/alive, FN-2) is not a tool for the
    // plainest reason of all: it is one browser reporting on its own
    // RTCPeerConnection, and the assistant does not have one. A beat it could
    // send would be a claim about media nobody is carrying. For the same reason
    // hold, resume, switch, view and rejoin (29/12/2026) are not tools: each is
    // a device saying what its own microphone does, or taking a call up.
    { key: "comms_call_summary", service: (c, p, caller) => onLive(c, async (lc) => { await requireFeature(lc, "call_recording"); return pipeline.getSummary(lc, { callId: p.call_id, actor: caller }); }), schema: asks({ call_id: idFrom("list_comms_calls") }), permission: { module: "MOD-64V", action: "view" }, describe: "The summary draft or posted summary of one of the user's own calls, with its language, provenance and the minutes missing from its transcript (participants only)." },
  ],
  writes: [
    { key: "create_comms_channel", service: (c, p, actor) => onLive(c, (lc) => service.createChannel(lc, { data: p, actor })), schema: validator.schemas.channel, permission: { module: "MOD-64T", action: "create" }, confirm: true, describe: "Create a channel (department/project/file/direct/client)." },
    { key: "post_comms_message", service: (c, p, actor) => onLive(c, (lc) => service.postMessage(lc, { groupId: p.group_id, body: p.body, actor })), schema: validator.schemas.message, permission: { module: "MOD-64T", action: "create" }, confirm: true, describe: "Post a message to a channel. To mention a member, write @ and their full name exactly as the channel's members list shows it (`@Timothee Massomba`), or `@all` for every member: each person named is told the message names them." },
    // The conversation menu (owner decision, 09/12/2026, audit K4): the group's creator renames it; anyone leaves.
    { key: "rename_comms_group", service: (c, p, actor) => onLive(c, (lc) => service.renameChannel(lc, { id: p.group_id, name: p.name, actor })), schema: z.object({ group_id: z.string().uuid(), name: z.string().trim().min(1).max(120) }).strict(), permission: { module: "MOD-64T", action: "edit" }, confirm: true, describe: "Rename a group conversation. Only the person who created the group may." },
    { key: "leave_comms_group", service: (c, p, actor) => onLive(c, (lc) => service.leaveChannel(lc, { groupId: p.group_id, actor })), schema: z.object({ group_id: z.string().uuid() }).strict(), permission: { module: "MOD-64T", action: "view" }, confirm: true, describe: "Leave a group conversation: it stops appearing in the user's chats." },
  ],
};
