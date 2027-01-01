/**
 * How a remote image of an email leaves by a route: the limit on how many one
 * person asks for, and the headers it goes out with. Mail and a lead's Emails
 * tab both serve them (remote-image.service.js), and share this one budget.
 */
"use strict";

const { makeLimiter } = require("../../../shared/http/rate-limit");

/* Per user, not per IP: an office behind one NAT is many readers. A newsletter
 * can carry sixty images, so the budget is a person paging through mail, not a
 * crawler. */
const remoteImageLimiter = makeLimiter({
  name: "mail-remote-image",
  max: 600,
  windowMs: 5 * 60 * 1000,
  keyGenerator: (req) => `mail-img:${req.user && req.user.user_id ? req.user.user_id : req.ip}`,
});

function sendImage(res, { contentType, buffer }) {
  res.setHeader("Content-Type", contentType);
  // Private: the request carries the reader's token. A day, because the same
  // newsletter reopened should not fetch its pictures again.
  res.setHeader("Cache-Control", "private, max-age=86400");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.end(buffer);
}

module.exports = { remoteImageLimiter, sendImage };
