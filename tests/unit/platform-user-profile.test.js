"use strict";

/**
 * Staff profiles in the admin console (0131): photo, job title and contact
 * details (phone, WhatsApp, address, time zone), asked for by the owner on
 * 3 Dec 2026.
 *
 *   1. The validator: a blank field clears it, numbers and time zones are
 *      checked, and editing yourself can never touch your role or status.
 *   2. The service writes the profile columns and records WHICH fields changed
 *      in the Audit Trail, never the values.
 *   3. A photo goes through the image engine with profile "avatar", the key the
 *      engine RETURNS is what is stored, and the replaced photo is removed.
 *   4. Your own profile needs no capability; someone else's needs users.write.
 *   5. The console's limits are the API's.
 */

const fs = require("fs");
const path = require("path");

const mockQuery = jest.fn();
jest.mock("../../src/services/platform/db", () => ({ query: (...a) => mockQuery(...a) }));
jest.mock("../../src/services/platform/roles.service", () => ({ exists: async () => true }));
jest.mock("../../src/config/logger", () => ({ logger: { info() {}, warn() {}, error() {}, debug() {} } }));
const mockStore = jest.fn();
jest.mock("../../src/services/image-pipeline.service", () => ({ storeImage: (...a) => mockStore(...a) }));
const mockDelete = jest.fn(async () => {});
const mockGet = jest.fn(async () => Buffer.from("img"));
jest.mock("../../src/services/storage.service", () => ({ delete: (...a) => mockDelete(...a), get: (...a) => mockGet(...a) }));

const { schemas, PROFILE_LIMITS } = require("../../src/modules/platform/platform.validator");
const users = require("../../src/services/platform/users.service");

const ID = "0b7c4f1e-7b1a-4f59-9c1e-2c8f0b6f1a11";
const OTHER = "1c8d5a2f-8c2b-4a6a-8d2f-3d9f1c7a2b22";

beforeEach(() => {
  mockQuery.mockReset();
  mockStore.mockReset();
  mockDelete.mockClear();
});

/** SQL text of every call, and the audit rows written. */
const sqls = () => mockQuery.mock.calls.map((c) => c[0]);
const audits = () => mockQuery.mock.calls.filter((c) => /platform_audit/.test(c[0])).map((c) => c[1]);

describe("validator", () => {
  const me = (body) => schemas.myProfile.safeParse(body);

  test("a blank field clears it", () => {
    const r = me({ job_title: "  ", phone: "", address: "", time_zone: "" });
    expect(r.success).toBe(true);
    expect(r.data).toEqual({ job_title: null, phone: null, address: null, time_zone: null });
  });

  test("phone numbers are the digits people type", () => {
    expect(me({ phone: "+237 6 99 00 00 00" }).success).toBe(true);
    expect(me({ whatsapp: "(0)20 7946 0000" }).success).toBe(true);
    expect(me({ phone: "call me" }).success).toBe(false);
    expect(me({ whatsapp: "+" + "1".repeat(40) }).success).toBe(false);
  });

  test("a time zone must be one the runtime knows", () => {
    expect(me({ time_zone: "Africa/Douala" }).success).toBe(true);
    expect(me({ time_zone: "Africa/Lagos" }).success).toBe(true);
    expect(me({ time_zone: "Mars/Olympus" }).success).toBe(false);
  });

  test("limits hold", () => {
    expect(me({ job_title: "x".repeat(PROFILE_LIMITS.JOB_TITLE_MAX) }).success).toBe(true);
    expect(me({ job_title: "x".repeat(PROFILE_LIMITS.JOB_TITLE_MAX + 1) }).success).toBe(false);
    expect(me({ address: "x".repeat(PROFILE_LIMITS.ADDRESS_MAX + 1) }).success).toBe(false);
  });

  test("editing yourself cannot reach your role or status", () => {
    expect(me({ role: "PLATFORM_ROOT_ADMIN" }).success).toBe(false);
    expect(me({ is_active: true }).success).toBe(false);
  });

  test("an admin edit carries the profile too", () => {
    const r = schemas.userUpdate.safeParse({ full_name: "A", job_title: "Managing Partner", time_zone: "Africa/Douala" });
    expect(r.success).toBe(true);
    expect(r.data.job_title).toBe("Managing Partner");
  });
});

describe("service", () => {
  test("a profile save writes the columns and audits field names, not values", async () => {
    mockQuery.mockImplementation(async (sql) => {
      if (/^\s*SELECT/i.test(sql)) return { rows: [{ platform_user_id: ID, role: "PLATFORM_SUPPORT", is_active: true }] };
      if (/^\s*UPDATE/i.test(sql)) return { rows: [{ platform_user_id: ID, job_title: "Managing Partner" }] };
      return { rows: [] };
    });
    const row = await users.updateProfile(ID, { job_title: "Managing Partner", phone: "+237 600 000 000" });
    expect(row.job_title).toBe("Managing Partner");
    const update = mockQuery.mock.calls.find((c) => /^\s*UPDATE/i.test(c[0]));
    expect(update[0]).toMatch(/job_title = \$1, phone = \$2/);
    expect(update[1]).toEqual(["Managing Partner", "+237 600 000 000", ID]);
    // The id is a bound parameter. Without the `$` Postgres reads `= 3` as an
    // integer and fails with "operator does not exist: uuid = integer".
    expect(update[0]).toMatch(/WHERE platform_user_id = \$3 RETURNING/);
    const [actor, action, ref, payload] = audits()[0];
    expect([actor, action, ref]).toEqual([ID, "platform_user.profile_updated", `platform_user:${ID}`]);
    expect(payload).toEqual({ fields: ["job_title", "phone"], by_self: true });
    expect(JSON.stringify(payload)).not.toMatch(/237/);
  });

  test("every staff edit binds the id as a parameter, never as a bare number", async () => {
    mockQuery.mockImplementation(async (sql) => {
      if (/^\s*SELECT/i.test(sql)) return { rows: [{ platform_user_id: ID, role: "PLATFORM_SUPPORT", is_active: true }] };
      if (/^\s*UPDATE/i.test(sql)) return { rows: [{ platform_user_id: ID }] };
      return { rows: [] };
    });
    const cases = [
      [{ fullName: "A Person" }, 1],
      [{ role: "PLATFORM_BILLING" }, 1],
      [{ isActive: false }, 1],
      [{ fullName: "A Person", role: "PLATFORM_BILLING", isActive: true, profile: { job_title: "Lead", time_zone: "Africa/Douala" } }, 5],
    ];
    for (const [input, fields] of cases) {
      mockQuery.mockClear();
      await users.update(ID, { ...input, actorId: OTHER });
      const update = mockQuery.mock.calls.find((c) => /^\s*UPDATE/i.test(c[0]));
      expect(update[1]).toHaveLength(fields + 1);
      expect(update[1][fields]).toBe(ID);
      expect(update[0]).toContain(`WHERE platform_user_id = $${fields + 1} RETURNING`);
      // Every placeholder in the statement is `$n` and points at a real value.
      const used = [...update[0].matchAll(/\$(\d+)/g)].map((m) => Number(m[1]));
      expect(Math.max(...used)).toBe(update[1].length);
    }
  });

  test("every read carries the profile and whether there is a photo, never the key", async () => {
    mockQuery.mockResolvedValue({ rows: [] });
    await users.list();
    expect(sqls()[0]).toMatch(/job_title, phone, whatsapp, address, time_zone, avatar_updated_at, \(avatar_key IS NOT NULL\) AS has_avatar/);
    expect(sqls()[0]).not.toMatch(/SELECT[^;]*\bavatar_key,/);
  });

  test("a photo goes through the image engine as an avatar, and the old one is removed", async () => {
    mockQuery.mockImplementation(async (sql) => {
      if (/SELECT avatar_key/.test(sql)) return { rows: [{ avatar_key: "platform/avatars/old.jpg", avatar_mime: "image/jpeg" }] };
      if (/^\s*UPDATE/i.test(sql)) return { rows: [{ platform_user_id: ID, has_avatar: true }] };
      return { rows: [] };
    });
    mockStore.mockResolvedValue({ key: "platform/avatars/new.webp", content_type: "image/webp" });
    const file = { buffer: Buffer.from("raw"), mimetype: "image/jpeg", originalname: "me.jpg" };
    const row = await users.setAvatar(ID, file, OTHER);
    expect(row.has_avatar).toBe(true);
    const [input, opts] = mockStore.mock.calls[0];
    expect(opts.profile).toBe("avatar");
    expect(opts.key).toMatch(new RegExp(`^platform/avatars/${ID}_[0-9a-f]{12}\\.jpg$`));
    expect(input.buffer).toBe(file.buffer);
    const update = mockQuery.mock.calls.find((c) => /^\s*UPDATE/i.test(c[0]));
    expect(update[1]).toEqual([ID, "platform/avatars/new.webp", "image/webp"]);
    expect(mockDelete).toHaveBeenCalledWith("platform/avatars/old.jpg");
    expect(audits()[0].slice(0, 2)).toEqual([OTHER, "platform_user.avatar_set"]);
  });

  test("anything that is not a photo is refused at the door", async () => {
    mockQuery.mockResolvedValue({ rows: [{ avatar_key: null }] });
    await expect(users.setAvatar(ID, { buffer: Buffer.from("x"), mimetype: "application/pdf" }, ID)).rejects.toMatchObject({ status: 415 });
    await expect(
      users.setAvatar(ID, { buffer: Buffer.alloc(users.MAX_AVATAR_BYTES + 1), mimetype: "image/png" }, ID),
    ).rejects.toMatchObject({ status: 413 });
    expect(mockStore).not.toHaveBeenCalled();
  });

  test("no photo is a 404, not an empty image", async () => {
    mockQuery.mockResolvedValue({ rows: [{ avatar_key: null }] });
    await expect(users.avatarBytes(ID)).rejects.toMatchObject({ status: 404 });
  });
});

describe("routes", () => {
  const src = fs.readFileSync(path.join(__dirname, "../../src/modules/platform/platform.routes.js"), "utf8");
  const line = (re) => (src.split("\n").find((l) => re.test(l)) || "");

  test("your own profile needs no capability", () => {
    expect(line(/router\.patch\("\/me\/profile"/)).not.toMatch(/requireCap/);
    expect(line(/router\.patch\("\/me\/profile"/)).toMatch(/validate\("myProfile"\)/);
    expect(line(/router\.post\("\/me\/avatar"/)).not.toMatch(/requireCap/);
  });

  test("someone else's photo: users.read to see, users.write to change", () => {
    expect(line(/router\.get\("\/users\/:id\/avatar"/)).toMatch(/requireCap\("users\.read"\)/);
    expect(line(/router\.post\("\/users\/:id\/avatar"/)).toMatch(/requireCap\("users\.write"\)/);
    expect(line(/router\.delete\("\/users\/:id\/avatar"/)).toMatch(/requireCap\("users\.write"\)/);
  });

  test("the /me routes act on the caller, whatever id the request names", async () => {
    const c = require("../../src/modules/platform/platform.controller");
    const seen = [];
    const spies = [
      jest.spyOn(users, "get").mockImplementation(async (id) => { seen.push(["get", id]); return {}; }),
      jest.spyOn(users, "updateProfile").mockImplementation(async (id) => { seen.push(["updateProfile", id]); return {}; }),
      jest.spyOn(users, "setAvatar").mockImplementation(async (id, _f, by) => { seen.push(["setAvatar", id, by]); return {}; }),
      jest.spyOn(users, "clearAvatar").mockImplementation(async (id, by) => { seen.push(["clearAvatar", id, by]); return {}; }),
      jest.spyOn(users, "avatarBytes").mockImplementation(async (id) => { seen.push(["avatarBytes", id]); return { buffer: Buffer.from("x"), mime: "image/webp" }; }),
    ];
    const req = () => ({ platformUser: { platform_user_id: ID }, params: { id: OTHER }, body: { platform_user_id: OTHER, job_title: "X" }, file: {} });
    const res = { json() { return this; }, set() { return this; }, send() { return this; }, status() { return this; } };
    const run = (h) => new Promise((resolve, reject) => { Promise.resolve(h(req(), res, reject)).then(resolve, reject); });
    try {
      for (const h of [c.myProfile, c.myProfileUpdate, c.myAvatarSet, c.myAvatarClear, c.myAvatarBytes]) await run(h);
    } finally {
      spies.forEach((s) => s.mockRestore());
    }
    expect(seen).toEqual([
      ["get", ID],
      ["updateProfile", ID],
      ["setAvatar", ID, ID],
      ["clearAvatar", ID, ID],
      ["avatarBytes", ID],
    ]);
  });

  test("all of it sits behind sign-in", () => {
    expect(src.indexOf("router.use(platformAuth)")).toBeLessThan(src.indexOf('"/me/profile"'));
  });
});

test("the console's limits are the API's", () => {
  const consoleSrc = fs.readFileSync(path.join(__dirname, "../../platform-console/src/lib/profile.ts"), "utf8");
  for (const [name, value] of Object.entries(PROFILE_LIMITS)) {
    expect(consoleSrc).toMatch(new RegExp(`${name}: ${value},`));
  }
});
