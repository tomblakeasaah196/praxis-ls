"use strict";
/**
 * "Revoke All Others" on My Security keeps the session that pressed it, and
 * the list says which row that session is (My Workspace audit, items 66-67).
 *
 * killAllForUser took every live row for the person, the current one
 * included, so the button signed its own user out while its confirm dialog
 * said "This session stays". And with the current session always among the
 * killed, "No other sessions to revoke." could never be reached.
 */

const mockSessionStore = { removeSession: jest.fn() };
const mockIdentityCache = { invalidateUser: jest.fn(), getGrants: jest.fn() };
const mockEmit = { audit: jest.fn(), emitEvent: jest.fn() };
jest.mock("../../src/shared/cache/session-store", () => mockSessionStore);
jest.mock("../../src/shared/cache/identity-cache", () => mockIdentityCache);
jest.mock("../../src/shared/events/emit", () => mockEmit);

const repo = require("../../src/modules/security/session/session.repo");
const service = require("../../src/modules/security/session/session.service");

function client(rows = []) {
  return {
    calls: [],
    async query(text, params) {
      this.calls.push({ text, params });
      return { rows };
    },
  };
}

beforeEach(() => jest.clearAllMocks());

describe("session.repo killAllForUser", () => {
  it("leaves the named session alone", async () => {
    const c = client();
    await repo.killAllForUser(c, "u1", "u1", { except: "s-here" });
    const { text, params } = c.calls[0];
    expect(text).toMatch(/session_id <> \$3/);
    expect(params).toEqual(["u1", "u1", "s-here"]);
  });

  it("kills every live session when nothing is excepted", async () => {
    const c = client();
    await repo.killAllForUser(c, "u1", "admin");
    expect(c.calls[0].text).not.toMatch(/session_id <>/);
    expect(c.calls[0].params).toEqual(["u1", "admin"]);
  });
});

describe("session.service killAllMine", () => {
  it("passes the caller's own session as the one to keep", async () => {
    const spy = jest.spyOn(repo, "killAllForUser").mockResolvedValue(["s-other"]);
    const out = await service.killAllMine(client(), { user_id: "u1", session_id: "s-here" });
    expect(spy).toHaveBeenCalledWith(expect.anything(), "u1", "u1", { except: "s-here" });
    expect(mockSessionStore.removeSession).toHaveBeenCalledWith("s-other", "u1");
    expect(mockSessionStore.removeSession).not.toHaveBeenCalledWith("s-here", expect.anything());
    expect(out).toEqual({ changed: true, data: { killed: 1 } });
    spy.mockRestore();
  });

  it("says there was nothing to revoke when only this session is live", async () => {
    const spy = jest.spyOn(repo, "killAllForUser").mockResolvedValue([]);
    const out = await service.killAllMine(client(), { user_id: "u1", session_id: "s-here" });
    expect(out).toEqual({ changed: false, message: "No other sessions to revoke.", data: { killed: 0 } });
    spy.mockRestore();
  });
});

describe("session.service mine", () => {
  it("marks the current session and names each device", async () => {
    const spy = jest.spyOn(repo, "listForUser").mockResolvedValue({
      total: 3,
      rows: [
        { session_id: "s-here", user_agent: "Mozilla/5.0 (Windows NT 10.0) AppleWebKit Chrome/120.0 Safari/537.36" },
        { session_id: "s-phone", device_label: "Work phone", user_agent: "whatever" },
        { session_id: "s-odd", user_agent: "SomethingUnknown/1.0" },
      ],
    });
    const out = await service.mine(client(), { user_id: "u1", session_id: "s-here" });
    expect(out.total).toBe(3);
    expect(out.rows.map((r) => [r.session_id, r.current, r.device])).toEqual([
      ["s-here", true, "Chrome on Windows"],
      ["s-phone", false, "Work phone"],
      ["s-odd", false, null],
    ]);
    spy.mockRestore();
  });

  it("marks nothing current for a token with no session", async () => {
    const spy = jest.spyOn(repo, "listForUser").mockResolvedValue({ total: 1, rows: [{ session_id: "s1" }] });
    const out = await service.mine(client(), { user_id: "u1" });
    expect(out.rows[0].current).toBe(false);
    spy.mockRestore();
  });
});
