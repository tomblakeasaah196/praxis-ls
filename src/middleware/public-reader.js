/**
 * "This route has no signed-in reader": the website, the portal, sign-in itself.
 *
 * The company wall (ACC-09) shows nothing to a connection nobody was named on,
 * so a route reached without signing in must say so by name, or it would find
 * no login to sign in to and no staff to publish. What such a route lets out is
 * decided by its own answer, exactly as before the wall.
 *
 * It goes BEFORE the routes. A signed-in route after it is unaffected:
 * `authMiddleware` names the person, and the last word is theirs.
 * tests/unit/company-wall-viewers.test.js walks every route of the app and
 * fails on one that names nobody.
 */
"use strict";

const { SYSTEM } = require("../shared/db/viewer");

function publicReader(req, _res, next) {
  if (req.viewAs) req.viewAs(SYSTEM);
  next();
}

module.exports = { publicReader };
