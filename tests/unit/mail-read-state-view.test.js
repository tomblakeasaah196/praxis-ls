/**
 * Marking a conversation read is the reader's own state (Smart Comms audit M3).
 *
 * `email_message_state` is keyed by (message, user), so a read-only reader
 * marking an email read changes nobody else's view of it. The route asked for
 * MOD-72 `edit` all the same, and every unread email a reader opened showed
 * "No permission for MOD-72.edit". It is `view` now; the bulk route, which also
 * moves and deletes, keeps `edit` as its floor.
 */
"use strict";

const fs = require("fs");
const path = require("path");

const src = fs.readFileSync(
  path.resolve(__dirname, "../../src/modules/mail/mail/mail.routes.js"),
  "utf8",
);
const line = (p) => src.split("\n").find((l) => l.startsWith(`router.post("${p}"`)) || "";

test("POST /threads/:id/read asks for view", () => {
  expect(line("/threads/:id/read")).toMatch(/requirePermission\(M, "view"\)/);
  expect(line("/threads/:id/read")).toMatch(/requireVisibleThread\(\)/);
});

test("stars and bulk keep edit", () => {
  expect(line("/threads/:id/star")).toMatch(/requirePermission\(M, "edit"\)/);
  expect(line("/threads/bulk")).toMatch(/requirePermission\(M, "edit"\)/);
});

test("the read state the route writes is per user", () => {
  const repo = fs.readFileSync(
    path.resolve(__dirname, "../../src/modules/mail/mail/thread.repo.js"),
    "utf8",
  );
  const setRead = repo.slice(repo.indexOf("const setThreadRead"), repo.indexOf("const setThreadStarred"));
  expect(setRead).toMatch(/INSERT INTO email_message_state \(email_message_id, user_id/);
  expect(setRead).toMatch(/ON CONFLICT \(email_message_id, user_id\)/);
});

test("labels left Mail with their routes (audit M7)", () => {
  expect(src).not.toMatch(/router\.\w+\("\/labels/);
  expect(src).not.toMatch(/"\/threads\/:id\/label"/);
});
