/**
 * Points git at the repository's own hooks (.githooks/), so the pre-push check
 * is on for everyone who ran `npm install`. Run by the root `prepare` script.
 *
 * It never fails an install: in GitHub Actions, in a Docker build (no .git,
 * and only package.json copied in) or outside a git checkout it does nothing.
 *
 * It does NOT stand aside for a bare `CI` variable. A claude.ai/code cloud
 * session is a container that may set one, and those sessions push too: the
 * check has to be there as well. Nothing per machine is needed: the cloud
 * environment's setup script runs `npm ci`, and that runs this.
 *
 * What counts as "pointed at the right place", and what is corrected or left
 * alone, is scripts/ci/hooks-path.js, shared with `npm run ci`, link-worktree.js
 * and the push check run by hand.
 */
"use strict";

const path = require("path");

try {
  const said = require("./hooks-path").ensure(path.resolve(__dirname, "../.."));
  if (said) console.warn(said);
} catch {
  // No git, or not a checkout: nothing to install, and an install never fails for it.
}
