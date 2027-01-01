/** What a request's `mail` says of its email window (MAI-40), for a controller. */
"use strict";

const emailWindow = require("./email-window");
const { sendContext } = require("../../operations/_shared/paper-request");

/**
 * `{ ctx, choice, into }` for `emailWindow.post`, or null when no window was
 * open. Called BEFORE anything is written: a mailbox or a conversation that is
 * no longer this person's refuses here. `paper` is what the email opens, where
 * it may state somebody's pay: `{ docType, entityRef }` (emailWindow.offersFor).
 */
async function windowOf(req, paper = null) {
  const choice = (req.body && req.body.mail) || null;
  if (!choice) return null;
  const ctx = await sendContext(req);
  const offers = paper ? await emailWindow.offersFor(req, paper) : "ALL";
  return { ctx, choice, into: await emailWindow.chosen({ ctx, choice, offers }) };
}

module.exports = { windowOf };
