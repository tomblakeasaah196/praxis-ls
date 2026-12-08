"use strict";
const {
  canSee, clause, isTeamMailbox, teamVisibility, initialFor,
} = require("../../src/modules/mail/triage/visibility");
const fs = require("fs");
const path = require("path");

/**
 * Owner decision, 08/12/2026: a shared mailbox's mail is seen by everyone it
 * is shared with. Every thread used to be inserted with the column default,
 * PRIVATE, so a colleague given "Can send" on info@ opened an empty Inbox.
 */
describe("a shared mailbox's mail is born visible to its members", () => {
  test("shared and delegated mailboxes are team mailboxes; personal is not", () => {
    expect(isTeamMailbox("SHARED")).toBe(true);
    expect(isTeamMailbox("DELEGATED")).toBe(true);
    expect(isTeamMailbox("PERSONAL")).toBe(false);
  });

  test("a team mailbox is never PRIVATE, whatever the tenant policy says", () => {
    expect(teamVisibility("PRIVATE")).toBe("TEAM");
    expect(teamVisibility(undefined)).toBe("TEAM");
    expect(teamVisibility("TEAM")).toBe("TEAM");
    expect(teamVisibility("COMPANY")).toBe("COMPANY");
  });

  test("a new thread takes its visibility from its mailbox, PRIVATE only for a personal one", () => {
    const sql = initialFor("$1");
    expect(sql).toMatch(/c0\.kind IN \('SHARED','DELEGATED'\)/);
    expect(sql).toMatch(/ELSE 'TEAM'/);
    expect(sql).toMatch(/ELSE 'PRIVATE'/);
    expect(sql).toMatch(/c0\.email_connection_id = \$1/);
  });

  test("the thread upsert writes that visibility instead of leaving the PRIVATE column default", () => {
    const src = fs.readFileSync(
      path.join(__dirname, "../../src/modules/mail/mail/thread.repo.js"), "utf8");
    const insert = src.slice(src.indexOf("const upsertThread"), src.indexOf("ON CONFLICT (email_connection_id, thread_key)"));
    expect(insert).toMatch(/last_message_at, visibility\)/);
    expect(insert).toMatch(/visibility\.initialFor\("\$1"\)/);
  });
});

describe("visibility predicate", () => {
  test("a Private thread is invisible to a colleague with only membership", () => {
    const r = canSee({ visibility: "PRIVATE" }, { userId: "u2", isOwner: false, isMember: true, isShared: false });
    expect(r.ok).toBe(false);
  });

  test("the owner sees Private", () => {
    expect(canSee({ visibility: "PRIVATE" }, { isOwner: true }).ok).toBe(true);
  });

  test("Team requires membership", () => {
    expect(canSee({ visibility: "TEAM" }, { isMember: false }).ok).toBe(false);
    expect(canSee({ visibility: "TEAM" }, { isMember: true }).ok).toBe(true);
  });

  test("God-Mode can see Private but flags break-glass", () => {
    const r = canSee({ visibility: "PRIVATE" }, { isGodMode: true, isOwner: false, isShared: false });
    expect(r.ok).toBe(true);
    expect(r.breakglass).toBe(true);
  });

  test("there is one SQL clause", () => {
    expect(clause("$1")).toMatch(/visibility = 'PRIVATE'/);
    expect(clause("$1")).toMatch(/email_thread_share/);
  });
});
