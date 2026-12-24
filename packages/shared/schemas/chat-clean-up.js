"use strict";
/**
 * "Clean Up and Send" in a chat (24/12/2026): what the composer sends and how
 * long a message it may be. Shared because the composer must offer the button
 * on exactly the messages the API accepts: a button that is then refused costs
 * the person the one clean-up each message has.
 */

const { z } = require("zod");

/** Far past any chat message; what one short model call corrects in a breath. */
const MAX_TEXT = 6000;

/** Two letters side by side: something to correct. An emoji or a figure is not. */
const HAS_WORDS = /\p{L}{2}/u;

/** Is there anything here for a clean-up to do, and will the API take it? */
function canCleanUp(value) {
  const text = String(value == null ? "" : value).trim();
  return text.length <= MAX_TEXT && HAS_WORDS.test(text);
}

const schema = z
  .object({
    text: z
      .string()
      .trim()
      .min(1, "Write a message first.")
      .max(MAX_TEXT, "This message is too long to clean up."),
  })
  .strict();

module.exports = { schema, canCleanUp, MAX_TEXT };
