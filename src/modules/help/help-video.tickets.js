"use strict";
/**
 * Stream tickets. A `<video>`, a `<track>` and an `<img>` cannot send an Authorization header, and the
 * API authenticates by header only, so the reader's player (and the console's preview) is handed
 * addresses that carry a ticket: a short-lived token, signed by the API, naming ONE revision of ONE
 * video and who it was issued to. It is issued only after the full check (the reader's gate, §7.4, or
 * the console's `help.read`), so holding one proves that check was passed a few hours ago.
 *
 * What it cannot do: open anything else. Its `typ` is not an access token's, so `authMiddleware` and
 * `platformAuth` both refuse it, and a revision that is replaced or unpublished stops answering at once
 * (the media route checks the video's current state on every request).
 */
const jwt = require("jsonwebtoken");
const { config } = require("../../config/env");
const { AppError } = require("../../utils/errors");

const TYP = "help_media";
/** Long enough for a person to watch a long video with pauses; short enough to be worthless on a log. */
const TTL_SECONDS = 6 * 60 * 60;

/** `viewer` is "reader" (a tenant user) or "staff" (the console's preview, which may see a draft). */
function issue({ slug, revisionId, viewer, subject }) {
  return jwt.sign({ typ: TYP, slug, rev: revisionId, viewer, sub: String(subject || "") }, config.JWT_ACCESS_SECRET, {
    expiresIn: TTL_SECONDS,
  });
}

function verify(ticket) {
  let payload;
  try {
    payload = jwt.verify(String(ticket || ""), config.JWT_ACCESS_SECRET);
  } catch {
    // An expired or altered ticket is the same refusal: the player asks for a fresh one.
    throw new AppError("HELP_TICKET_INVALID", "This video link has expired. Open the video again.", 403);
  }
  if (!payload || payload.typ !== TYP || !payload.slug || !payload.rev) {
    throw new AppError("HELP_TICKET_INVALID", "This video link has expired. Open the video again.", 403);
  }
  return payload;
}

module.exports = { issue, verify, TTL_SECONDS };
