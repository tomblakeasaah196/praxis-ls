"use strict";

/**
 * Quick PIN for the admin console (platform 0132), asked for by the owner on
 * 3 Dec 2026: sign in with the email and four digits, from any device, exactly
 * like the tenant app's Quick PIN.
 *
 *   1. The validator: four digits, and setting one always names the password.
 *   2. Setting, changing and removing: the current password is checked, a weak
 *      PIN is refused, the hash is argon2 and never read back, and every change
 *      reaches the Audit Trail and the person.
 *   3. Signing in: the right PIN opens a session the way the password does.
 *   4. The two switch-offs: five misses in a row, and ten in any 30 days (which
 *      a right PIN does not reset). Only the password, then a new PIN, brings
 *      it back.
 *   5. A wrong email answers exactly as a wrong PIN does.
 *   6. The routes: rate limited like the password, and self-scoped.
 *
 * argon2 and the JWT layer are real; only the platform database is an
 * in-memory table, which follows the statements the service sends.
 */

const fs = require("fs");
const path = require("path");
const argon2 = require("argon2");

const OWNER = "0b7c4f1e-7b1a-4f59-9c1e-2c8f0b6f1a11";
const OTHER = "1c8d5a2f-8c2b-4a6a-8d2f-3d9f1c7a2b22";
const PASSWORD = "Correct-Horse-Battery-9";
const MOCK_DAY = 86_400_000;

const mockUsers = new Map();
const mockPins = new Map();
const mockAudit = [];
const mockSessions = [];
let mockClock = Date.parse("2026-12-03T12:00:00Z");

jest.mock("../../src/config/logger", () => ({ logger: { info() {}, warn() {}, error() {}, debug() {} } }));
const mockAlert = jest.fn(async () => ({}));
jest.mock("../../src/services/platform/notifications.service", () => ({ create: (...a) => mockAlert(...a) }));

jest.mock("../../src/services/platform/db", () => ({
  query: async (sql, params = []) => {
    const q = sql.replace(/\s+/g, " ").trim();
    const userById = (id) => [...mockUsers.values()].find((u) => u.platform_user_id === id);

    if (/FROM platform\.platform_user u LEFT JOIN platform\.platform_quick_pin q/.test(q)) {
      const u = [...mockUsers.values()].find((x) => x.email === params[0]);
      if (!u) return { rows: [] };
      const p = mockPins.get(u.platform_user_id);
      return { rows: [{ ...u, pin_hash: p ? p.pin_hash : null }] };
    }
    if (/^SELECT platform_user_id, password_hash, is_active FROM platform\.platform_user/.test(q)) {
      const u = userById(params[0]);
      return { rows: u ? [u] : [] };
    }
    if (/^SELECT created_at, updated_at, last_used_at FROM platform\.platform_quick_pin/.test(q)) {
      const p = mockPins.get(params[0]);
      return { rows: p ? [{ created_at: p.created_at, updated_at: p.updated_at, last_used_at: p.last_used_at }] : [] };
    }
    if (/^INSERT INTO platform\.platform_quick_pin/.test(q)) {
      const had = mockPins.get(params[0]);
      const now = new Date(mockClock).toISOString();
      const row = {
        pin_hash: params[1],
        failed_attempts: 0,
        window_started_at: null,
        window_failures: 0,
        created_at: had ? had.created_at : now,
        updated_at: now,
        last_used_at: had ? had.last_used_at : null,
      };
      mockPins.set(params[0], row);
      return { rows: [{ created_at: row.created_at, updated_at: row.updated_at, last_used_at: row.last_used_at, inserted: !had }] };
    }
    if (/^DELETE FROM platform\.platform_quick_pin/.test(q)) {
      const had = mockPins.delete(params[0]);
      return { rows: had ? [{ platform_user_id: params[0] }] : [], rowCount: had ? 1 : 0 };
    }
    if (/^UPDATE platform\.platform_quick_pin SET failed_attempts = failed_attempts \+ 1/.test(q)) {
      const p = mockPins.get(params[0]);
      if (!p) return { rows: [] };
      // The statement's CASE: a window older than 30 days starts again at this miss.
      const stale = p.window_started_at === null || p.window_started_at < mockClock - 30 * MOCK_DAY;
      p.failed_attempts += 1;
      p.window_failures = stale ? 1 : p.window_failures + 1;
      p.window_started_at = stale ? mockClock : p.window_started_at;
      return { rows: [{ failed_attempts: p.failed_attempts, window_failures: p.window_failures }] };
    }
    if (/^UPDATE platform\.platform_quick_pin SET failed_attempts = 0, last_used_at = now\(\)/.test(q)) {
      const p = mockPins.get(params[0]);
      if (p) {
        p.failed_attempts = 0;
        p.last_used_at = new Date(mockClock).toISOString();
      }
      return { rows: [] };
    }
    if (/^INSERT INTO platform\.platform_audit/.test(q)) {
      mockAudit.push({ actor: params[0], action: params[1], ref: params[2], payload: params[3] });
      return { rows: [] };
    }
    if (/^UPDATE platform\.platform_user SET last_login_at = now\(\)/.test(q)) {
      const u = userById(params[0]);
      if (u) u.last_login_at = new Date(mockClock).toISOString();
      return { rows: [] };
    }
    if (/^INSERT INTO platform\.platform_session/.test(q)) {
      const id = require("crypto").randomUUID();
      mockSessions.push({ session_id: id, platform_user_id: params[0], ip: params[3], user_agent: params[4] });
      return { rows: [{ session_id: id }] };
    }
    throw new Error("unexpected SQL in test: " + q);
  },
}));

const pins = require("../../src/services/platform/quick-pin.service");
const { schemas } = require("../../src/modules/platform/platform.validator");

let passwordHash;
beforeAll(async () => {
  passwordHash = await argon2.hash(PASSWORD, { type: argon2.argon2id });
});

beforeEach(() => {
  mockUsers.clear();
  mockPins.clear();
  mockAudit.length = 0;
  mockSessions.length = 0;
  mockAlert.mockClear();
  mockClock = Date.parse("2026-12-03T12:00:00Z");
  mockUsers.set("owner@example.test", {
    platform_user_id: OWNER,
    email: "owner@example.test",
    full_name: "Owner",
    role: "PLATFORM_ROOT_ADMIN",
    is_active: true,
    password_hash: passwordHash,
    totp_secret_enc: null,
  });
});

/** What a failed call threw, in the shape the API sends it. */
async function failure(promise) {
  try {
    await promise;
  } catch (e) {
    return { code: e.code, status: e.status, message: e.message, details: e.details === undefined ? null : e.details };
  }
  throw new Error("expected the call to fail");
}

const signIn = (pin, email = "owner@example.test") => pins.pinLogin({ email, pin, ip: "198.51.100.7", userAgent: "jest" });
const actions = () => mockAudit.map((a) => a.action);

describe("validator", () => {
  test("a PIN is exactly four digits", () => {
    expect(schemas.pinLogin.safeParse({ email: "a@example.test", pin: "4826" }).success).toBe(true);
    for (const pin of ["482", "48261", "48a6", " 4826", "", 4826]) {
      expect(schemas.pinLogin.safeParse({ email: "a@example.test", pin }).success).toBe(false);
    }
  });

  test("setting a PIN always names the current password, and nothing else", () => {
    expect(schemas.pinSet.safeParse({ pin: "4826", current_password: "x" }).success).toBe(true);
    expect(schemas.pinSet.safeParse({ pin: "4826" }).success).toBe(false);
    expect(schemas.pinSet.safeParse({ pin: "4826", current_password: "" }).success).toBe(false);
    expect(schemas.pinSet.safeParse({ pin: "4826", current_password: "x", platform_user_id: OTHER }).success).toBe(false);
  });
});

describe("setting, changing and removing", () => {
  test("setting a PIN stores an argon2 hash, audits it and tells the person", async () => {
    const r = await pins.setPin(OWNER, { pin: "4826", currentPassword: PASSWORD, ip: "198.51.100.7" });
    expect(r.enabled).toBe(true);
    const stored = mockPins.get(OWNER).pin_hash;
    expect(stored).toMatch(/^\$argon2id\$/);
    expect(stored).not.toContain("4826");
    expect(await argon2.verify(stored, "4826")).toBe(true);
    expect(mockAudit).toEqual([
      { actor: OWNER, action: "platform_user.quick_pin.set", ref: `platform_user:${OWNER}`, payload: { ip: "198.51.100.7" } },
    ]);
    expect(mockAlert).toHaveBeenCalledWith(expect.objectContaining({
      toUserId: OWNER,
      type: "system",
      metadata: expect.objectContaining({ path: "/#/my-security" }),
    }));
  });

  test("setting it again is a change, and starts the attempts again", async () => {
    await pins.setPin(OWNER, { pin: "4826", currentPassword: PASSWORD });
    await expect(signIn("1357")).rejects.toMatchObject({ status: 401 });
    expect(mockPins.get(OWNER).failed_attempts).toBe(1);
    await pins.setPin(OWNER, { pin: "5093", currentPassword: PASSWORD });
    expect(actions()).toEqual(["platform_user.quick_pin.set", "platform_user.quick_pin.changed"]);
    expect(mockPins.get(OWNER).failed_attempts).toBe(0);
    await expect(signIn("4826")).rejects.toMatchObject({ status: 401 });
    await expect(signIn("5093")).resolves.toMatchObject({ token_type: "Bearer" });
  });

  test("the wrong current password sets nothing, and is not a 401", async () => {
    const f = await failure(pins.setPin(OWNER, { pin: "4826", currentPassword: "not-it" }));
    // A 401 would make the console think the sign-in expired and sign them out.
    expect(f).toMatchObject({ code: "INVALID_CURRENT_PASSWORD", status: 403 });
    expect(mockPins.size).toBe(0);
    expect(mockAudit).toEqual([]);
  });

  test("a guessable PIN is refused with the shared rule's words", async () => {
    for (const pin of ["1234", "1111", "1212", "1122", "9876"]) {
      const f = await failure(pins.setPin(OWNER, { pin, currentPassword: PASSWORD }));
      expect(f).toMatchObject({ code: "WEAK_PIN", status: 422 });
      expect(f.message).toMatch(/Pick something less guessable/);
    }
    expect(mockPins.size).toBe(0);
  });

  test("the status says on or off and when, never the hash", async () => {
    expect(await pins.getStatus(OWNER)).toEqual({ enabled: false, created_at: null, updated_at: null, last_used_at: null });
    await pins.setPin(OWNER, { pin: "4826", currentPassword: PASSWORD });
    const s = await pins.getStatus(OWNER);
    expect(s.enabled).toBe(true);
    expect(Object.keys(s).sort()).toEqual(["created_at", "enabled", "last_used_at", "updated_at"]);
  });

  test("removing it switches it off everywhere, audited", async () => {
    await pins.setPin(OWNER, { pin: "4826", currentPassword: PASSWORD });
    mockAlert.mockClear();
    expect(await pins.removePin(OWNER, { ip: "198.51.100.7" })).toMatchObject({ enabled: false });
    expect(actions()).toEqual(["platform_user.quick_pin.set", "platform_user.quick_pin.removed"]);
    expect(mockAlert).toHaveBeenCalledWith(expect.objectContaining({ title: "Your Quick PIN was turned off" }));
    await expect(signIn("4826")).rejects.toMatchObject({ status: 401 });
    expect(await failure(pins.removePin(OWNER))).toMatchObject({ status: 404 });
  });
});

describe("signing in with the PIN", () => {
  beforeEach(async () => {
    await pins.setPin(OWNER, { pin: "4826", currentPassword: PASSWORD });
    mockAudit.length = 0;
    mockAlert.mockClear();
  });

  test("the right PIN opens a session, the way the password does", async () => {
    const r = await signIn("4826");
    expect(r).toMatchObject({ token_type: "Bearer", user: { platform_user_id: OWNER, email: "owner@example.test" } });
    expect(typeof r.access_token).toBe("string");
    expect(typeof r.refresh_token).toBe("string");
    expect(Array.isArray(r.user.capabilities)).toBe(true);
    expect(mockSessions).toEqual([expect.objectContaining({ platform_user_id: OWNER, ip: "198.51.100.7", user_agent: "jest" })]);
    expect(mockUsers.get("owner@example.test").last_login_at).toBeTruthy();
    expect(mockPins.get(OWNER).last_used_at).toBeTruthy();
  });

  test("the email is matched however it was typed", async () => {
    await expect(signIn("4826", "  Owner@Example.TEST ")).resolves.toMatchObject({ token_type: "Bearer" });
  });

  test("a wrong PIN is refused and counted", async () => {
    const f = await failure(signIn("5093"));
    expect(f).toMatchObject({ code: "INVALID_CREDENTIALS", status: 401, details: null });
    expect(mockPins.get(OWNER).failed_attempts).toBe(1);
    expect(mockSessions).toEqual([]);
  });

  test("five wrong PINs in a row switch it off, audited, and the person is told", async () => {
    for (let i = 0; i < 4; i += 1) await failure(signIn("5093"));
    expect(mockPins.has(OWNER)).toBe(true);
    await failure(signIn("5093"));
    expect(mockPins.has(OWNER)).toBe(false);
    expect(mockAudit).toEqual([
      expect.objectContaining({
        action: "platform_user.quick_pin.locked_out",
        ref: `platform_user:${OWNER}`,
        payload: { in_a_row: 5, in_window: 5, ip: "198.51.100.7" },
      }),
    ]);
    expect(mockAlert).toHaveBeenCalledWith(expect.objectContaining({
      toUserId: OWNER,
      title: "Your Quick PIN was switched off after too many wrong attempts",
      body: expect.stringMatching(/5 times in a row/),
    }));
    // The right PIN no longer opens anything.
    expect(await failure(signIn("4826"))).toMatchObject({ code: "INVALID_CREDENTIALS", status: 401 });
    expect(mockSessions).toEqual([]);
  });

  test("only the password, then a new PIN, brings it back", async () => {
    for (let i = 0; i < 5; i += 1) await failure(signIn("5093"));
    await expect(signIn("4826")).rejects.toMatchObject({ status: 401 });
    await pins.setPin(OWNER, { pin: "4826", currentPassword: PASSWORD });
    await expect(signIn("4826")).resolves.toMatchObject({ token_type: "Bearer" });
  });

  test("a right PIN ends the run of misses", async () => {
    for (let i = 0; i < 4; i += 1) await failure(signIn("5093"));
    await signIn("4826");
    expect(mockPins.get(OWNER).failed_attempts).toBe(0);
    for (let i = 0; i < 4; i += 1) await failure(signIn("5093"));
    expect(mockPins.has(OWNER)).toBe(true);
  });

  test("ten wrong PINs in 30 days switch it off, right PINs in between or not", async () => {
    for (let i = 0; i < 4; i += 1) await failure(signIn("5093"));
    await signIn("4826");
    mockClock += 10 * MOCK_DAY;
    for (let i = 0; i < 4; i += 1) await failure(signIn("5093"));
    await signIn("4826");
    mockClock += 10 * MOCK_DAY;
    await failure(signIn("5093"));
    expect(mockPins.has(OWNER)).toBe(true);
    await failure(signIn("5093"));
    expect(mockPins.has(OWNER)).toBe(false);
    const lock = mockAudit.find((a) => a.action === "platform_user.quick_pin.locked_out");
    expect(lock.payload).toMatchObject({ in_a_row: 2, in_window: 10 });
    expect(mockAlert).toHaveBeenCalledWith(expect.objectContaining({ body: expect.stringMatching(/10 times in 30 days/) }));
  });

  test("misses older than 30 days stop counting", async () => {
    for (let i = 0; i < 4; i += 1) await failure(signIn("5093"));
    await signIn("4826");
    for (let i = 0; i < 4; i += 1) await failure(signIn("5093"));
    await signIn("4826");
    mockClock += 31 * MOCK_DAY;
    for (let i = 0; i < 4; i += 1) await failure(signIn("5093"));
    expect(mockPins.has(OWNER)).toBe(true);
    expect(mockPins.get(OWNER).window_failures).toBe(4);
  });

  test("an account with an authenticator secret is not signed in by the PIN alone", async () => {
    mockUsers.get("owner@example.test").totp_secret_enc = "enc";
    expect(await failure(signIn("4826"))).toMatchObject({ code: "2FA_NOT_IMPLEMENTED", status: 501 });
    expect(mockSessions).toEqual([]);
  });

  test("a deactivated account cannot use its PIN", async () => {
    mockUsers.get("owner@example.test").is_active = false;
    expect(await failure(signIn("4826"))).toMatchObject({ code: "INVALID_CREDENTIALS", status: 401 });
    expect(mockSessions).toEqual([]);
  });
});

describe("the answer never says whether the email exists", () => {
  beforeEach(async () => {
    await pins.setPin(OWNER, { pin: "4826", currentPassword: PASSWORD });
    mockUsers.set("nopin@example.test", {
      platform_user_id: OTHER,
      email: "nopin@example.test",
      full_name: "No Pin",
      role: "PLATFORM_SUPPORT",
      is_active: true,
      password_hash: passwordHash,
      totp_secret_enc: null,
    });
  });

  test("a wrong email, no PIN and a wrong PIN all get the same answer", async () => {
    const wrongPin = await failure(signIn("5093"));
    const wrongEmail = await failure(signIn("5093", "nobody@example.test"));
    const noPin = await failure(signIn("5093", "nopin@example.test"));
    expect(wrongEmail).toEqual(wrongPin);
    expect(noPin).toEqual(wrongPin);
    expect(wrongPin).toEqual({
      code: "INVALID_CREDENTIALS",
      status: 401,
      message: expect.stringMatching(/^That email and PIN don't match\./),
      details: null,
    });
  });

  test("the miss that switches the PIN off answers the same way too", async () => {
    const answers = [];
    for (let i = 0; i < 5; i += 1) answers.push(await failure(signIn("5093")));
    const stranger = await failure(signIn("5093", "nobody@example.test"));
    for (const a of answers) expect(a).toEqual(stranger);
  });

  test("an unknown email still pays for an argon2 verification", async () => {
    const spy = jest.spyOn(argon2, "verify");
    try {
      await failure(signIn("5093", "nobody@example.test"));
      expect(spy).toHaveBeenCalledTimes(1);
      expect(spy.mock.calls[0][0]).toMatch(/^\$argon2id\$/);
    } finally {
      spy.mockRestore();
    }
  });
});

describe("routes", () => {
  const router = require("../../src/modules/platform/platform.routes");
  const { loginLimiter, changePasswordLimiter, changePasswordKey } = require("../../src/shared/http/rate-limit");
  const src = fs.readFileSync(path.join(__dirname, "../../src/modules/platform/platform.routes.js"), "utf8");
  const route = (method, p) => {
    const layer = router.stack.find((l) => l.route && l.route.path === p && l.route.methods[method]);
    return layer ? layer.route.stack.map((h) => h.handle) : null;
  };

  test("PIN sign-in is public, and spends the password sign-in's budget of failures", () => {
    const pinLogin = route("post", "/auth/pin/login");
    expect(pinLogin).not.toBeNull();
    // The same limiter INSTANCE as /auth/login, so the two share one count per address.
    expect(pinLogin[0]).toBe(loginLimiter);
    expect(route("post", "/auth/login")[0]).toBe(loginLimiter);
    expect(src.indexOf('"/auth/pin/login"')).toBeLessThan(src.indexOf("router.use(platformAuth)"));
  });

  test("your own PIN sits behind sign-in, and setting it is limited per person", () => {
    expect(src.indexOf("router.use(platformAuth)")).toBeLessThan(src.indexOf('"/me/pin"'));
    expect(route("put", "/me/pin")).toContain(changePasswordLimiter);
    expect(route("get", "/me/pin")).not.toBeNull();
    expect(route("delete", "/me/pin")).not.toBeNull();
  });

  test("the setting limiter counts per platform user, not per office", () => {
    const keyOf = changePasswordKey;
    expect(keyOf({ platformUser: { platform_user_id: OWNER }, ip: "198.51.100.7" })).toBe(`platform:${OWNER}`);
    expect(keyOf({ user: { user_id: OTHER }, ip: "198.51.100.7" })).toBe(`user:${OTHER}`);
    expect(keyOf({ ip: "198.51.100.7" })).toBe("ip:198.51.100.7");
  });

  test("the /me/pin handlers act on the caller, whatever id the request names", async () => {
    const c = require("../../src/modules/platform/platform.controller");
    const seen = [];
    const spies = [
      jest.spyOn(pins, "getStatus").mockImplementation(async (id) => { seen.push(["getStatus", id]); return {}; }),
      jest.spyOn(pins, "setPin").mockImplementation(async (id, b) => { seen.push(["setPin", id, b.pin, b.currentPassword]); return {}; }),
      jest.spyOn(pins, "removePin").mockImplementation(async (id) => { seen.push(["removePin", id]); return {}; }),
    ];
    const req = () => ({
      platformUser: { platform_user_id: OWNER },
      params: { id: OTHER },
      body: { platform_user_id: OTHER, pin: "4826", current_password: PASSWORD },
      ip: "198.51.100.7",
      get: () => "jest",
    });
    const res = { json() { return this; }, status() { return this; } };
    const run = (h) => new Promise((resolve, reject) => { Promise.resolve(h(req(), res, reject)).then(resolve, reject); });
    try {
      for (const h of [c.myPinStatus, c.myPinSet, c.myPinRemove]) await run(h);
    } finally {
      spies.forEach((s) => s.mockRestore());
    }
    expect(seen).toEqual([
      ["getStatus", OWNER],
      ["setPin", OWNER, "4826", PASSWORD],
      ["removePin", OWNER],
    ]);
  });
});
