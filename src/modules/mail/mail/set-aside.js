/**
 * Two rules the database cannot keep for itself (16420), kept here.
 *
 *   1. An email is in no conversation if and only if it was SET ASIDE, for one
 *      of two reasons: it is an old version of a draft (DRAFT), or the second
 *      copy of an email that was sent once (DUPLICATE). Without a conversation
 *      nobody can see it, so one that lost its conversation any other way would
 *      be lost without a word.
 *   2. What became of the mailbox's draft once its email had left is one of
 *      four words.
 *
 * A migration above 13791 may only add plain columns to a table it did not
 * create, or no new organisation can be made (tests/unit/
 * migration-constraint-ordering.test.js). So every statement that writes these
 * columns takes them from here: `insertMessage` (thread.repo), `setDraftsAside`
 * and `joinCopies` (set-aside.repo), `markSent` (outbox.repo) and `setOutcome`
 * (server-draft.repo).
 *
 * PURE.
 */
"use strict";

const REASONS = ["DRAFT", "DUPLICATE"];
const OUTCOMES = ["PENDING", "TRASHED", "CHANGED", "GONE"];

function oneOf(words, word, what) {
  if (!words.includes(word)) throw new Error(`${what}: ${word} is not one of ${words.join(", ")}`);
  return word;
}

/** The outcome, or an error when it is not one of the four. */
const outcome = (word) => oneOf(OUTCOMES, word, "server_draft_outcome");

/** The SET list that takes a stored row out of its conversation, and says why and from where. */
const takeOut = (reason) => `set_aside_reason = '${oneOf(REASONS, reason, "set_aside_reason")}', set_aside_at = now(),
            set_aside_thread_id = email_thread_id, email_thread_id = NULL`;

/**
 * Where a new row is stored: in its conversation, or beside it as the second
 * copy of `duplicateOf`. Neither is an error.
 */
function place({ email_thread_id: threadId = null, duplicate_of: duplicateOf = null }) {
  if (duplicateOf) return { threadId: null, reason: "DUPLICATE", asideFrom: threadId };
  if (!threadId) throw new Error("An email needs its conversation, or a reason to be in none");
  return { threadId, reason: null, asideFrom: null };
}

module.exports = { REASONS, OUTCOMES, outcome, takeOut, place };
