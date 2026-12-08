/**
 * When a conversation in the address bar will never open for this person.
 *
 * Audit of 08/12/2026: 1,091 refused requests in two days on
 * `GET /smartcomm/channels/:id/messages`. A person was in TEST, the chat lived in
 * LIVE, and the thread re-asked every 8 seconds for as long as the tab stayed
 * open, because nothing stopped the poll on a refusal. Chat is now live in both
 * modes, which removes that cause, but the loop had other doors: a person
 * removed from a group, a link to a channel that was deleted, a bookmark from
 * before the switch. Each one is the same answer said again forever.
 *
 * These codes are the server saying the conversation is not theirs to read,
 * which no amount of asking again changes. A network failure or a 500 is NOT
 * here: those can pass, and the poll is what notices when they do.
 */
const REFUSED = new Set([
  // smartcomm.service assertMember: not a member, or no such channel (the two
  // are answered alike on purpose, so an id's existence is not disclosed).
  "NOT_A_MEMBER",
  "NOT_FOUND",
  // The role has lost Smart Comms itself.
  "PERMISSION_DENIED",
  // A malformed id in the address bar.
  "INVALID_VALUE",
]);

export function isRefusedChannel(code: string | null | undefined): boolean {
  return !!code && REFUSED.has(code);
}
