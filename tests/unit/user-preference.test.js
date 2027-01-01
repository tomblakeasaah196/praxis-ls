/**
 * Per-user preferences (src/modules/preference) — appearance and shell.
 *
 * The behaviours worth pinning for APPEARANCE are the three that a careless
 * refactor breaks silently: absent ≠ null in the PUT body, only typography is
 * writable, and a font-family string is screened before it is written into a
 * style attribute.
 *
 * For SHELL it is one behaviour, and it is the one the icon rail is built on:
 * "never chosen" (null) and "deliberately empty" ([]) are different answers,
 * because the first is what makes the rail arrive pre-populated on a first
 * login and the second is what lets someone clear it.
 */
"use strict";

const service = require("../../src/modules/preference/preference.service");
const {
  validateAppearance,
  validateShell,
  validateLanguage,
  validateMail,
} = require("../../src/modules/preference/preference.validator");
const { appLanguage } = require("../../src/shared/notifications/mail/language");

/** Minimal in-memory stand-in for the `user_preference` table, in a company whose Default Language is given. */
function fakeClient(companyLanguage = "fr") {
  const rows = new Map(); // `${user}|${section}|${key}` -> value
  return {
    rows,
    query: jest.fn(async (sql, params) => {
      if (/^(ROLLBACK TO |RELEASE )?SAVEPOINT/.test(sql.trim())) return { rows: [] };
      if (/FROM corporate_entity/.test(sql)) return { rows: [{ default_language: companyLanguage }] };
      if (/^SELECT/.test(sql.trim())) {
        const [userId, section] = params;
        const out = [];
        for (const [k, value] of rows) {
          const [u, s, key] = k.split("|");
          // One person, or a list of them (language.js).
          if ([userId].flat().includes(u) && s === section) out.push({ user_id: u, key, value });
        }
        return { rows: out };
      }
      if (/^INSERT/.test(sql.trim())) {
        const [userId, section, key, value] = params;
        rows.set(`${userId}|${section}|${key}`, JSON.parse(value));
        return { rows: [] };
      }
      if (/^DELETE/.test(sql.trim())) {
        const [userId, section, key] = params;
        if (key === undefined) {
          for (const k of [...rows.keys()]) {
            if (k.startsWith(`${userId}|${section}|`)) rows.delete(k);
          }
        } else {
          rows.delete(`${userId}|${section}|${key}`);
        }
        return { rows: [] };
      }
      throw new Error(`unexpected SQL: ${sql}`);
    }),
  };
}

const USER = "11111111-1111-1111-1111-111111111111";

describe("user appearance preferences", () => {
  it("returns every key as null when the user has overridden nothing", async () => {
    const c = fakeClient();
    await expect(service.getAppearance(c, USER)).resolves.toEqual({
      fontDisplay: null,
      fontBody: null,
      fontMono: null,
      textSize: null,
    });
  });

  it("round-trips a saved font", async () => {
    const c = fakeClient();
    const saved = await service.setAppearance(c, {
      userId: USER,
      fontBody: '"Lora Variable", Lora, serif',
    });
    expect(saved.fontBody).toBe('"Lora Variable", Lora, serif');
    await expect(service.getAppearance(c, USER)).resolves.toMatchObject({
      fontBody: '"Lora Variable", Lora, serif',
      fontDisplay: null,
    });
  });

  /**
   * The distinction the whole partial-update contract rests on. If an absent
   * key were treated as null, saving the body font alone would wipe the display
   * and mono overrides — the user changes one dropdown and loses two settings.
   */
  it("leaves untouched keys alone and treats null as a delete", async () => {
    const c = fakeClient();
    await service.setAppearance(c, {
      userId: USER,
      fontDisplay: "Inter",
      fontBody: "Lora",
      fontMono: "Cascadia",
      textSize: null,
    });

    // Absent keys survive.
    const afterPartial = await service.setAppearance(c, {
      userId: USER,
      fontBody: "Merriweather",
    });
    expect(afterPartial).toEqual({
      fontDisplay: "Inter",
      fontBody: "Merriweather",
      fontMono: "Cascadia",
      textSize: null,
    });

    // Explicit null clears exactly one.
    const afterClear = await service.setAppearance(c, {
      userId: USER,
      fontBody: null,
    });
    expect(afterClear).toEqual({
      fontDisplay: "Inter",
      fontBody: null,
      fontMono: "Cascadia",
      textSize: null,
    });
  });

  it("treats an empty string like null, so a cleared field inherits rather than blanks", async () => {
    const c = fakeClient();
    await service.setAppearance(c, { userId: USER, fontDisplay: "Inter" });
    await expect(
      service.setAppearance(c, { userId: USER, fontDisplay: "   " }),
    ).resolves.toMatchObject({
      fontDisplay: null,
    });
  });

  it("stores a text size, refuses an unknown one, and clears it with null (meeting 5)", async () => {
    const c = fakeClient();
    expect((await service.setAppearance(c, { userId: USER, textSize: "lg" })).textSize).toBe("lg");
    await expect(service.setAppearance(c, { userId: USER, textSize: "huge" }))
      .rejects.toMatchObject({ code: "BAD_TEXT_SIZE" });
    expect((await service.setAppearance(c, { userId: USER, textSize: null })).textSize).toBeNull();
  });

  it("resets every override in one call", async () => {
    const c = fakeClient();
    await service.setAppearance(c, {
      userId: USER,
      fontDisplay: "Inter",
      fontBody: "Lora",
      fontMono: "Cascadia",
      textSize: null,
    });
    await expect(service.resetAppearance(c, USER)).resolves.toEqual({
      fontDisplay: null,
      fontBody: null,
      fontMono: null,
      textSize: null,
    });
  });

  /**
   * Colour and logo are the COMPANY's identity. A user who POSTs them should
   * not have them quietly stored — the allow-list is the boundary, so prove
   * that a field outside it never reaches the table.
   */
  it("ignores non-typography fields — a user cannot restyle the brand", async () => {
    const c = fakeClient();
    await service.setAppearance(c, {
      userId: USER,
      primary: "#ff0000",
      logoUrl: "/evil.png",
      name: "Not Your Corp",
    });
    expect([...c.rows.keys()]).toHaveLength(0);
  });

  /**
   * The stored value is written straight into a CSS custom property by the
   * client, so it is the one place a stored string can escape into a
   * stylesheet. These are the shapes that would let it.
   */
  it.each([
    ["a closing declaration", "Inter; background: url(https://evil.example/x)"],
    ["a block escape", "Inter} body{display:none"],
    ["a remote font fetch", "url(https://evil.example/f.woff2)"],
    ["an import", '@import "https://evil.example/x.css"'],
    ["a markup break-out", "Inter</style><script>alert(1)</script>"],
  ])("rejects %s", async (_label, value) => {
    const c = fakeClient();
    await expect(
      service.setAppearance(c, { userId: USER, fontBody: value }),
    ).rejects.toMatchObject({
      status: 422,
      code: "BAD_FONT",
    });
    expect([...c.rows.keys()]).toHaveLength(0);
  });

  it("rejects an over-long stack", async () => {
    const c = fakeClient();
    await expect(
      service.setAppearance(c, { userId: USER, fontBody: "x".repeat(201) }),
    ).rejects.toMatchObject({
      status: 422,
    });
  });
});

describe("appearance validator", () => {
  const run = (body) => {
    const req = { body };
    const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
    const next = jest.fn();
    validateAppearance(req, res, next);
    return { req, res, next };
  };

  it("strips keys the caller never sent, preserving absent-vs-null", () => {
    const { req, next } = run({ fontBody: "Lora" });
    expect(next).toHaveBeenCalled();
    expect(Object.keys(req.body)).toEqual(["fontBody"]);
  });

  it("keeps an explicit null — it is how an override is cleared", () => {
    const { req, next } = run({ fontBody: null });
    expect(next).toHaveBeenCalled();
    expect(req.body).toEqual({ fontBody: null });
  });

  it("422s a non-string font", () => {
    const { res, next } = run({ fontBody: 42 });
    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(422);
  });

  it("tolerates an empty body — a PUT that changes nothing is not an error", () => {
    const { req, next } = run({});
    expect(next).toHaveBeenCalled();
    expect(req.body).toEqual({});
  });
});

describe("shell preferences", () => {
  it("returns every key as null before the user has arranged anything", async () => {
    const c = fakeClient();
    await expect(service.getShell(c, USER)).resolves.toEqual({
      ribbonPinned: null,
      railPins: null,
      towerPins: null,
      kpiPins: null,
      railHintSeen: null,
      quotationView: null,
      dismissedNotices: null,
    });
  });

  it("keeps how a person reads a quotation, by family or by line", async () => {
    const c = fakeClient();
    await service.setShell(c, { userId: USER, quotationView: "LINE" });
    await expect(service.getShell(c, USER)).resolves.toMatchObject({ quotationView: "LINE", ribbonPinned: null });
  });

  it("round-trips the ribbon's pinned state", async () => {
    const c = fakeClient();
    await expect(
      service.setShell(c, { userId: USER, ribbonPinned: false }),
    ).resolves.toMatchObject({
      ribbonPinned: false,
    });
    await expect(service.getShell(c, USER)).resolves.toMatchObject({
      ribbonPinned: false,
    });

    await service.setShell(c, { userId: USER, ribbonPinned: true });
    await expect(service.getShell(c, USER)).resolves.toMatchObject({
      ribbonPinned: true,
    });
  });

  /**
   * `false` is a value, not an absence. A service that tested truthiness rather
   * than `undefined` would store "pinned" and silently discard every attempt to
   * collapse the ribbon — a bug that reads as "the button does nothing".
   */
  it("stores false rather than treating it as no answer", async () => {
    const c = fakeClient();
    await service.setShell(c, {
      userId: USER,
      ribbonPinned: false,
      railHintSeen: false,
    });
    expect([...c.rows.values()]).toEqual([false, false]);
  });

  /**
   * THE DISTINCTION THE RAIL DEPENDS ON. null means "never chosen", and the
   * client answers that with its starter set; [] means "I cleared it". Collapse
   * the two and either the rail can never be emptied, or it arrives empty on
   * everyone's first login.
   */
  it("keeps 'never chosen' and 'deliberately empty' apart", async () => {
    const c = fakeClient();
    await service.setShell(c, { userId: USER, railPins: [] });
    await expect(service.getShell(c, USER)).resolves.toMatchObject({
      railPins: [],
    });

    await service.setShell(c, { userId: USER, railPins: null });
    await expect(service.getShell(c, USER)).resolves.toMatchObject({
      railPins: null,
    });
  });

  it("leaves untouched keys alone", async () => {
    const c = fakeClient();
    await service.setShell(c, {
      userId: USER,
      ribbonPinned: false,
      railPins: ["finance"],
      railHintSeen: true,
    });
    await expect(
      service.setShell(c, { userId: USER, railPins: ["finance", "fleet"] }),
    ).resolves.toEqual({
      ribbonPinned: false,
      railPins: ["finance", "fleet"],
      towerPins: null,
      kpiPins: null,
      railHintSeen: true,
      quotationView: null,
      dismissedNotices: null,
    });
  });

  /** The Control Tower's shortcut grid is a second independent pin list
   *  persisted through the same envelope. Same shape, same "absent vs null"
   *  rule, so the same test coverage applies. */
  it("keeps rail and tower pin lists apart", async () => {
    const c = fakeClient();
    await service.setShell(c, {
      userId: USER,
      railPins: ["finance"],
      towerPins: ["operations", "wms"],
    });
    await expect(service.getShell(c, USER)).resolves.toMatchObject({
      railPins: ["finance"],
      towerPins: ["operations", "wms"],
    });
    // Clearing one leaves the other in place.
    await service.setShell(c, { userId: USER, towerPins: [] });
    await expect(service.getShell(c, USER)).resolves.toMatchObject({
      railPins: ["finance"],
      towerPins: [],
    });
  });

  it("ignores fields outside the section — this endpoint cannot write a font", async () => {
    const c = fakeClient();
    await service.setShell(c, {
      userId: USER,
      fontBody: "Lora",
      theme: "dark",
    });
    expect([...c.rows.keys()]).toHaveLength(0);
  });
});

describe("shell validator", () => {
  const run = (body) => {
    const req = { body };
    const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
    const next = jest.fn();
    validateShell(req, res, next);
    return { req, res, next };
  };

  it("accepts an empty pin list — clearing the rail is a legal request", () => {
    const { req, next } = run({ railPins: [] });
    expect(next).toHaveBeenCalled();
    expect(req.body).toEqual({ railPins: [] });
  });

  it("takes the two ways to read a quotation, and no other", () => {
    expect(run({ quotationView: "FAMILY" }).req.body).toEqual({ quotationView: "FAMILY" });
    const { res, next } = run({ quotationView: "TILES" });
    expect(res.status).toHaveBeenCalledWith(422);
    expect(next).not.toHaveBeenCalled();
  });

  it("keeps an explicit null apart from an absent key", () => {
    expect(run({ railPins: null }).req.body).toEqual({ railPins: null });
    expect(run({ ribbonPinned: true }).req.body).toEqual({
      ribbonPinned: true,
    });
  });

  /** The rail is a strip of icons a dozen tall. A request carrying hundreds is
   *  not a preference, and the row it writes is billed to the tenant. */
  it("422s an unbounded pin list", () => {
    const { res, next } = run({
      railPins: Array.from({ length: 40 }, (_, i) => `p${i}`),
    });
    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(422);
  });

  it("422s a pin that is not a string", () => {
    const { res } = run({ railPins: [{ to: "/finance" }] });
    expect(res.status).toHaveBeenCalledWith(422);
  });

  it("accepts and bounds towerPins the same way as railPins", () => {
    expect(run({ towerPins: [] }).req.body).toEqual({ towerPins: [] });
    expect(run({ towerPins: null }).req.body).toEqual({ towerPins: null });
    // Same 16-item cap as railPins — the Control Tower grid caps at 11 but the
    // envelope is shared, so a client sending a longer list is still bounded.
    const bloated = run({
      towerPins: Array.from({ length: 40 }, (_, i) => `p${i}`),
    });
    expect(bloated.next).not.toHaveBeenCalled();
    expect(bloated.res.status).toHaveBeenCalledWith(422);
  });

  it("422s a non-boolean pinned state", () => {
    const { res } = run({ ribbonPinned: "yes" });
    expect(res.status).toHaveBeenCalledWith(422);
  });
});

describe('kpiPins — the band selection rides the shell envelope (KPI guide D1/D5)', () => {
  /**
   * THE THIRD PIN LIST, THE FOURTH LIE AVOIDED. kpiPins persists through the
   * same partial-PUT contract as rail/tower pins — one rule, three surfaces —
   * and inherits the doctrine that made the rail usable: null means "no choice
   * made; follow the role default", [] means "I cleared my band on purpose".
   * Collapse them and clearing becomes impossible; forget the cap and the
   * fixed-four layout promise lives only in the client.
   */
  it("keeps 'never chosen' and 'deliberately empty' apart for the band too", async () => {
    const c = fakeClient();
    await service.setShell(c, { userId: USER, kpiPins: [] });
    await expect(service.getShell(c, USER)).resolves.toMatchObject({ kpiPins: [] });
    await service.setShell(c, { userId: USER, kpiPins: null });
    await expect(service.getShell(c, USER)).resolves.toMatchObject({ kpiPins: null });
  });

  it("round-trips an ordered selection — order is the layout, so it is data", async () => {
    const c = fakeClient();
    await service.setShell(c, { userId: USER, kpiPins: ["compliance_open", "revenue"] });
    await expect(service.getShell(c, USER)).resolves.toMatchObject({
      kpiPins: ["compliance_open", "revenue"],
    });
    await service.setShell(c, { userId: USER, kpiPins: ["revenue", "compliance_open"] });
    await expect(service.getShell(c, USER)).resolves.toMatchObject({
      kpiPins: ["revenue", "compliance_open"],
    });
  });

  it("is independent of the other pin lists", async () => {
    const c = fakeClient();
    await service.setShell(c, { userId: USER, towerPins: ["wms"], kpiPins: ["revenue"] });
    await service.setShell(c, { userId: USER, kpiPins: null });
    await expect(service.getShell(c, USER)).resolves.toMatchObject({
      towerPins: ["wms"],
      kpiPins: null,
    });
  });
});

describe('kpiPins validator', () => {
  const run = (body) => {
    const req = { body };
    const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
    const next = jest.fn();
    validateShell(req, res, next);
    return { req, res, next };
  };

  it("caps at four — the layout promise is enforced at the edge, not the renderer", () => {
    expect(run({ kpiPins: ["aa", "bb", "cc", "dd"] }).next).toHaveBeenCalled();
    const over = run({ kpiPins: ["aa", "bb", "cc", "dd", "ee"] });
    expect(over.next).not.toHaveBeenCalled();
    expect(over.res.status).toHaveBeenCalledWith(422);
  });

  it("422s a malformed id shape", () => {
    const { res, next } = run({ kpiPins: ["Not A Tile"] });
    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(422);
  });

  it("accepts null and [] — the two different answers (and only IDs known to the catalog paint; unknown ids resolve to nothing)", () => {
    expect(run({ kpiPins: null }).req.body).toEqual({ kpiPins: null });
    expect(run({ kpiPins: [] }).req.body).toEqual({ kpiPins: [] });
  });
});

describe("call preferences: do not disturb, quiet hours, hide last seen (calls audit PR-6)", () => {
  const { validateCalls } = require("../../src/modules/preference/preference.validator");
  const U = "u-calls";

  test("every key is present, null until chosen", async () => {
    const c = fakeClient();
    expect(await service.getCalls(c, U)).toEqual({
      noiseSuppression: null, doNotDisturb: null, quietHours: null, hideLastSeen: null,
    });
  });

  test("do not disturb and hide last seen are real booleans; quiet hours an HH:mm pair", async () => {
    const c = fakeClient();
    const out = await service.setCalls(c, {
      userId: U, doNotDisturb: true, hideLastSeen: "true", quietHours: { from: "22:00", to: "07:00" },
    });
    expect(out).toMatchObject({ doNotDisturb: true, hideLastSeen: true, quietHours: { from: "22:00", to: "07:00" } });
    const cleared = await service.setCalls(c, { userId: U, quietHours: null, doNotDisturb: null });
    expect(cleared).toMatchObject({ doNotDisturb: null, quietHours: null, hideLastSeen: true });
  });

  test("the validator refuses a malformed quiet-hours window", () => {
    const run = (body) => {
      let err = null;
      const res = { status: (code) => ({ json: () => { err = code; } }) };
      validateCalls({ body }, res, () => {});
      return err;
    };
    expect(run({ quietHours: { from: "22:00", to: "07:00" } })).toBeNull();
    expect(run({ quietHours: { from: "25:00", to: "07:00" } })).not.toBeNull();
    expect(run({ quietHours: { from: "22:00" } })).not.toBeNull();
    expect(run({ doNotDisturb: "yes" })).not.toBeNull();
  });
});

/**
 * The language of the app and of every email Praxis sends this person (owner,
 * 23/12/2026). Null is an answer of its own: "never chosen" follows the company.
 */
describe("the language a person picked", () => {
  const refused = (body) => {
    let status = null;
    const res = { status: (s) => { status = s; return res; }, json: () => res };
    validateLanguage({ body }, res, (err) => { if (err) status = err.status || 500; });
    return status;
  };

  it("is null until they pick, then what they picked, then null again", async () => {
    const c = fakeClient();
    await expect(service.getLanguage(c, USER)).resolves.toMatchObject({ language: null });
    await expect(service.setLanguage(c, { userId: USER, language: "fr" })).resolves.toMatchObject({ language: "fr" });
    await expect(service.setLanguage(c, { userId: USER, language: undefined })).resolves.toMatchObject({ language: "fr" });
    await expect(service.setLanguage(c, { userId: USER, language: null })).resolves.toMatchObject({ language: null });
    expect(c.rows.size).toBe(0);
  });

  it("reads a value it does not know as never chosen", async () => {
    const c = fakeClient();
    c.rows.set(`${USER}|language|code`, "de");
    await expect(service.getLanguage(c, USER)).resolves.toMatchObject({ language: null });
  });

  it("starts somebody who never picked in the company's Default Language", async () => {
    await expect(service.getLanguage(fakeClient("fr"), USER)).resolves.toEqual({ language: null, start: "fr" });
    await expect(service.getLanguage(fakeClient("en"), USER)).resolves.toEqual({ language: null, start: "en" });
    // Nothing chosen anywhere is English, on the screen and in the emails (owner, 31/12/2026).
    await expect(service.getLanguage(fakeClient(null), USER)).resolves.toEqual({ language: null, start: "en" });
  });

  it("leaves in English whoever was using Praxis before it followed the company", async () => {
    const c = fakeClient("fr");
    c.rows.set(`${USER}|language|${service.LANGUAGE_BEFORE_KEY}`, "en");
    // `language` stays null: their emails go on following the company.
    await expect(service.getLanguage(c, USER)).resolves.toEqual({ language: null, start: "en" });
    await service.setLanguage(c, { userId: USER, language: "fr" });
    await expect(service.getLanguage(c, USER)).resolves.toMatchObject({ language: "fr" });
  });

  it("comes with the sign-in, so the first page is already in it, and keeps nobody out when it cannot be read", async () => {
    const c = fakeClient("fr");
    await service.setLanguage(c, { userId: USER, language: "en" });
    await expect(service.languageForSignIn(c, USER)).resolves.toEqual({ language: "en", language_start: "fr" });
    const down = { query: jest.fn(async () => { throw new Error("down"); }) };
    await expect(service.languageForSignIn(down, USER)).resolves.toEqual({});
    // The company's alone could not be read: nothing is said about it, and the page stays as it is.
    const half = fakeClient("fr");
    const plain = half.query;
    half.query = jest.fn(async (sql, params) => {
      if (/FROM corporate_entity/.test(sql)) throw new Error("down");
      return plain(sql, params);
    });
    await expect(service.languageForSignIn(half, USER)).resolves.toEqual({ language: null, language_start: null });
  });

  it("is the language of a bell and of a chat message Praxis writes for them (LED-09)", async () => {
    // The screen's own answer, whatever it is: a message in another language would be a mistake to its reader.
    for (const company of ["fr", "en"]) {
      for (const before of [undefined, "en"]) {
        for (const picked of [undefined, "en", "fr"]) {
          const c = fakeClient(company);
          if (before) c.rows.set(`${USER}|language|${service.LANGUAGE_BEFORE_KEY}`, before);
          if (picked) await service.setLanguage(c, { userId: USER, language: picked });
          const { language, start } = await service.getLanguage(c, USER);
          await expect(appLanguage(c, USER)).resolves.toBe(language || start);
        }
      }
    }
    await expect(appLanguage({ query: jest.fn(async () => { throw new Error("down"); }) }, USER)).resolves.toBe("en");
  });

  it("is read where the person's account is, from TEST too", async () => {
    const asked = [];
    const inTest = { query: jest.fn(async (sql) => {
      asked.push(sql);
      if (/current_schema/.test(sql)) return { rows: [{ s: "sandbox" }] };
      return { rows: /live\.user_preference/.test(sql) ? [{ key: "code", value: "en" }] : [{ default_language: "fr" }] };
    }) };
    await expect(appLanguage(inTest, USER)).resolves.toBe("en");
    expect(asked.some((sql) => /FROM user_preference/.test(sql))).toBe(false);
  });

  it("accepts English, French and null, and refuses the rest", () => {
    for (const language of ["en", "fr", null]) expect(refused({ language })).toBeNull();
    for (const language of ["de", "", 1]) expect(refused({ language })).toBe(422);
  });
});

describe("the mailboxes somebody folds in the left column (MLB-03)", () => {
  const A = "11111111-1111-4111-8111-111111111111";
  const B = "22222222-2222-4222-8222-222222222222";
  const answer = (body) => {
    let status = 200;
    validateMail({ body }, { status: (s) => { status = s; return { json: () => {} }; } }, () => {});
    return status;
  };

  it("are remembered one by one, for them only, beside how they arrange their lists", async () => {
    const c = fakeClient();
    await service.setMail(c, { userId: "u1", folded: { [A]: true } });
    await service.setMail(c, { userId: "u1", folded: { [B]: false } });
    await service.setMail(c, { userId: "u1", arrange: { INBOX: { sort: "from", dir: "asc" } } });
    expect(await service.getMail(c, "u1")).toEqual({
      arrange: { INBOX: { sort: "from", dir: "asc" } },
      folded: { [A]: true, [B]: false },
    });
    expect(await service.getMail(c, "u2")).toEqual({ arrange: null, folded: null });
  });

  it("only a mailbox's own id is accepted, and never an endless list", () => {
    expect(answer({ folded: { [A]: true } })).toBe(200);
    expect(answer({ folded: { "ops@example.org": true } })).toBe(422);
    expect(answer({ folded: { [A]: "yes" } })).toBe(422);
    const many = Object.fromEntries(Array.from({ length: 201 }, (_, i) => [`11111111-1111-4111-8111-${String(i).padStart(12, "0")}`, true]));
    expect(answer({ folded: many })).toBe(422);
  });
});
