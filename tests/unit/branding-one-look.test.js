"use strict";
/**
 * Settings & Admin audit, branding (15/12/2026): one look for TEST and LIVE
 * (D2), checked colours (AP-02), an audit trail with the old values (AP-06),
 * the slug never saved back as the name (AP-11), named upload errors (PW-05),
 * the title-bar artwork's own upload (PW-04), the head cache dropped on save
 * (X-06), documents falling back to the company primary (X-05), and staff
 * emails wearing the company's look (D7, X-01).
 */

const mockAudit = jest.fn(async () => {});
jest.mock("../../src/shared/events/emit", () => ({ audit: (...a) => mockAudit(...a), emitEvent: jest.fn(async () => {}) }));
const mockStore = jest.fn(async (_file, { key }) => ({ public_url: `/media/${key}` }));
jest.mock("../../src/services/image-pipeline.service", () => ({ storeImage: (...a) => mockStore(...a) }));
const mockInvalidate = jest.fn();
jest.mock("../../src/shared/http/public-head", () => ({ invalidateHost: (...a) => mockInvalidate(...a) }));
jest.mock("../../src/services/tenant/registry.service", () => ({
  publicHosts: jest.fn(async () => ["www.acme.test"]),
  resolveBySlug: jest.fn(async () => ({ tenant_id: "t1" })),
  workspaceOrigin: jest.fn(async () => ({ origin: "https://acme.app.test" })),
}));

const fs = require("fs");
const path = require("path");
const repo = require("../../src/modules/branding/branding.repo");
const service = require("../../src/modules/branding/branding.service");
const controller = require("../../src/modules/branding/branding.controller");
const validator = require("../../src/modules/branding/branding.validator");
const brandLogo = require("../../src/services/brand-logo.service");
const kit = require("../../src/services/documents/templates/kit");
const { mailBrand } = require("../../src/services/mail-brand");
const { systemMailHtml } = require("../../src/services/mail-layout");

/** A fake connection over a key/value map of `live.setting` rows, recording SQL. */
function fakeDb(rows = {}) {
  const sql = [];
  const store = { ...rows };
  const client = {
    sql,
    store,
    query: jest.fn(async (text, params = []) => {
      sql.push(text);
      if (/^\s*SELECT key, value FROM live\.setting WHERE section = \$1/.test(text)) {
        return { rows: Object.entries(store).filter(([k]) => k.startsWith(`${params[0]}.`)).map(([k, value]) => ({ key: k.split(".")[1], value })) };
      }
      if (/^\s*INSERT INTO live\.setting/.test(text)) {
        store[`${params[0]}.${params[1]}`] = JSON.parse(params[2]);
        return { rows: [] };
      }
      if (/FROM live\.setting WHERE section = 'appearance' AND key = \$1/.test(text)) {
        const v = store[`appearance.${params[0]}`];
        return { rows: v === undefined ? [] : [{ value: v }] };
      }
      return { rows: [] };
    }),
  };
  return client;
}

function res() {
  return { body: null, json(b) { this.body = b; return this; } };
}
const run = async (handler, req) => {
  const r = res();
  await new Promise((resolve, reject) => {
    const out = handler(req, r, (err) => (err ? reject(err) : resolve()));
    Promise.resolve(out).then(resolve, reject);
  });
  return r.body;
};

beforeEach(() => {
  mockAudit.mockClear();
  mockStore.mockClear();
  mockInvalidate.mockClear();
});

describe("D2: Appearance and Login Screen are one look, held in LIVE", () => {
  test("every appearance and login read and write names live.setting", async () => {
    const db = fakeDb();
    await service.getBranding(db);
    await service.getLogin(db);
    await service.setBranding(db, { name: "Acme", actorId: "u1" });
    await service.setLogin(db, { headline: "Hi", actorId: "u1" });
    const brandSql = db.sql.filter((s) => /setting/.test(s));
    expect(brandSql.length).toBeGreaterThan(0);
    for (const s of brandSql) expect(s).toMatch(/live\.setting/);
    expect(repo.BRAND_TABLE).toBe("live.setting");
  });

  test("a signed-in request in TEST reads and writes through the live binding, never the sandbox one", async () => {
    const live = fakeDb({ "appearance.display_name": "Acme" });
    const sandbox = jest.fn(async () => {
      throw new Error("sandbox must not be used");
    });
    const req = {
      env: "sandbox",
      identityDb: (fn) => fn(live),
      tenantDb: sandbox,
      tenant: { slug: "acme", tenant_id: "t1" },
      hostname: "acme.app.test",
      user: { user_id: "u1" },
      body: { primary: "#112233" },
    };
    const got = await run(controller.get, req);
    expect(got.data.name).toBe("Acme");
    await run(controller.put, req);
    await run(controller.getLogin, req);
    await run(controller.putLogin, { ...req, body: { headline: "Welcome" } });
    expect(sandbox).not.toHaveBeenCalled();
    expect(live.store["appearance.primary_color"]).toBe("#112233");
    expect(live.store["login.headline"]).toBe("Welcome");
  });

  test("migration 15300 deletes only the sandbox copies of the two sections", () => {
    const sql = fs.readFileSync(path.join(__dirname, "../../migrations/tenant/15300_branding_one_look.sql"), "utf8");
    expect(sql).toMatch(/IF current_schema\(\) IS DISTINCT FROM 'sandbox' THEN\s+RETURN;/);
    expect(sql).toMatch(/DELETE FROM setting WHERE section IN \('appearance', 'login'\);/);
    expect(sql).toMatch(/^-- IRREVERSIBLE: \S/m);
  });

  test("provisioning seeds the Display Name in live only", () => {
    const src = fs.readFileSync(path.join(__dirname, "../../src/services/platform/provisioning.service.js"), "utf8");
    const fn = src.slice(src.indexOf("async function seedDisplayName"));
    expect(fn.slice(0, 800)).toContain("INSERT INTO live.setting");
    expect(fn.slice(0, 800)).not.toContain("sandbox");
  });
});

describe("AP-11: an unset name is never the slug saved back", () => {
  test("the public read says whether the name is the tenant's own", async () => {
    const req = { identityDb: (fn) => fn(fakeDb()), tenant: { slug: "acme" } };
    const body = await run(controller.get, req);
    expect(body.data).toMatchObject({ name: "acme", nameIsSet: false });
    const req2 = { identityDb: (fn) => fn(fakeDb({ "appearance.display_name": "Acme Freight" })), tenant: { slug: "acme" } };
    expect((await run(controller.get, req2)).data).toMatchObject({ name: "Acme Freight", nameIsSet: true });
  });
});

describe("the sign-in page opens in the company's language", () => {
  const db = (language) => {
    const c = fakeDb({ "appearance.display_name": "Acme" });
    const plain = c.query;
    c.query = jest.fn(async (text, params) =>
      /FROM corporate_entity/.test(text) ? { rows: language === undefined ? [] : [{ default_language: language }] } : plain(text, params));
    return c;
  };
  const answer = async (language) =>
    (await run(controller.get, { identityDb: (fn) => fn(db(language)), tenant: { slug: "acme" } })).data;

  test("the public read carries its Default Language, English when none is set", async () => {
    expect(await answer("en")).toMatchObject({ name: "Acme", defaultLanguage: "en" });
    expect(await answer("fr")).toMatchObject({ defaultLanguage: "fr" });
    expect(await answer(undefined)).toMatchObject({ defaultLanguage: "en" });
  });

  test("a read that failed is not a French company: the page keeps the language it is in", async () => {
    const c = db("en");
    const plain = c.query;
    c.query = jest.fn(async (text, params) => {
      if (/FROM corporate_entity/.test(text)) throw new Error("down");
      return plain(text, params);
    });
    const body = await run(controller.get, { identityDb: (fn) => fn(c), tenant: { slug: "acme" } });
    expect(body.data).toMatchObject({ name: "Acme" });
    expect(body.data).not.toHaveProperty("defaultLanguage");
  });

  test("migration 15765 marks whoever has signed in and never picked, and never writes a choice", () => {
    const sql = fs.readFileSync(path.join(__dirname, "../../migrations/tenant/15765_people_keep_the_language_they_have.sql"), "utf8");
    expect(sql).toMatch(/SELECT u\.user_id, 'language', 'before', '"en"'::jsonb/);
    expect(sql).toMatch(/u\.last_login_at IS NOT NULL/);
    expect(sql).not.toMatch(/INSERT[^;]*'code'\s*,/);
  });
});

describe("AP-02: colours and the radius are checked on the server", () => {
  const parse = (schema, v) => schema.safeParse(v);
  test("the route refuses a five-digit colour and a bare-number radius", () => {
    expect(parse(validator.schemas.appearance, { primary: "#F5821" }).success).toBe(false);
    expect(parse(validator.schemas.appearance, { radius: "12" }).success).toBe(false);
    expect(parse(validator.schemas.login, { accentOverride: "black" }).success).toBe(false);
    expect(parse(validator.schemas.appearance, { primary: "#F5821F", radius: "12px", secondary: "" }).success).toBe(true);
  });

  test("the service refuses it too, so no other caller can write it", async () => {
    const db = fakeDb();
    await expect(service.setBranding(db, { primary: "#F5821", actorId: "u1" })).rejects.toMatchObject({ code: "BAD_APPEARANCE" });
    expect(db.store["appearance.primary_color"]).toBeUndefined();
  });

  test("an emptied colour is stored as null, not as an empty string", async () => {
    const db = fakeDb({ "appearance.secondary_color": "#123456" });
    await service.setBranding(db, { secondary: "", actorId: "u1" });
    expect(db.store["appearance.secondary_color"]).toBeNull();
  });
});

describe("AP-06: the audit records the old values as well as the new", () => {
  test("only what changed, before and after", async () => {
    const db = fakeDb({ "appearance.primary_color": "#111111", "appearance.display_name": "Acme" });
    await service.setBranding(db, { primary: "#222222", name: "Acme", actorId: "u1" });
    const entry = mockAudit.mock.calls.at(-1)[1];
    expect(entry.before).toEqual({ primary: "#111111" });
    expect(entry.after).toEqual({ primary: "#222222" });
  });
});

describe("X-06: saving Appearance drops the public head cache", () => {
  test("the request host and every public host of the tenant", async () => {
    const req = {
      identityDb: (fn) => fn(fakeDb()),
      tenant: { slug: "acme", tenant_id: "t1" },
      hostname: "acme.app.test",
      user: { user_id: "u1" },
      body: { name: "Acme" },
    };
    await run(controller.put, req);
    expect(mockInvalidate.mock.calls.map((c) => c[0]).sort()).toEqual(["acme.app.test", "www.acme.test"]);
  });
});

describe("PW-04 and PW-05: uploads", () => {
  const png = `data:image/png;base64,${Buffer.alloc(600 * 1024).toString("base64")}`;
  test("a favicon too large names the favicon", async () => {
    await expect(service.uploadLogo({ dataUrl: png, slug: "acme", field: "favicon" })).rejects.toThrow("Favicon must be 512 KB or smaller");
    await expect(service.uploadLogo({ dataUrl: png, slug: "acme" })).rejects.toThrow("Logo must be 512 KB or smaller");
  });

  test("the upload route accepts the field name and nothing else", () => {
    expect(validator.schemas.upload.safeParse({ dataUrl: "data:image/png;base64,AA", field: "favicon" }).success).toBe(true);
    expect(validator.schemas.upload.safeParse({ dataUrl: "data:image/png;base64,AA", field: "hero" }).success).toBe(false);
    expect(validator.schemas.upload.safeParse({ dataUrl: "data:image/avif;base64,AA" }).success).toBe(false);
  });

  test("title-bar artwork has its own upload with the photo profile", async () => {
    const out = await service.uploadTitlebarImage({ dataUrl: "data:image/png;base64,AAAA", slug: "acme" });
    expect(out.titlebarImageUrl).toMatch(/^\/media\/tenant_acme\/branding\/titlebar_/);
    expect(mockStore.mock.calls[0][1].profile).toBe("photo");
  });
});

describe("X-05: documents fall back to the company primary before the house orange", () => {
  test("brandingPrimary reads live and expands three digits", async () => {
    expect(await brandLogo.brandingPrimary(fakeDb({ "appearance.primary_color": "#0AF" }))).toBe("#00aaff");
    expect(await brandLogo.brandingPrimary(fakeDb({ "appearance.primary_color": "nope" }))).toBeNull();
    expect(await brandLogo.brandingPrimary(fakeDb())).toBeNull();
  });

  test("the kit takes it as the accent and keeps #F5821F as the last resort", () => {
    expect(kit.defaults({ accent: "#0b1f3a" }).accent).toBe("#0b1f3a");
    expect(kit.defaults({ accent: null }).accent).toBe("#F5821F");
  });
});

describe("D7 and X-01: staff emails wear the company's look", () => {
  test("mailBrand reads the Display Name, primary and an absolute logo", async () => {
    const db = fakeDb({ "appearance.display_name": "Acme Freight", "appearance.primary_color": "#0B1F3A", "appearance.logo_url": "/media/tenant_acme/branding/logo.png" });
    const b = await mailBrand(db, { origin: "https://acme.app.test" });
    expect(b).toEqual({ name: "Acme Freight", primary: "#0B1F3A", onPrimary: null, logo: "https://acme.app.test/media/tenant_acme/branding/logo.png", subjectStyle: "SLASHES" });
  });

  test("the style of email subjects is part of the look, and one it does not know is the default (LAN-04)", async () => {
    const style = async (v) => (await mailBrand(fakeDb({ "appearance.email_subject_style": v }))).subjectStyle;
    expect(await style("ACTION_FIRST")).toBe("ACTION_FIRST");
    expect(await style("SHOUTING")).toBe("SLASHES");
  });

  test("an unreadable brand sends as the product, never throws", async () => {
    const db = { query: jest.fn(async () => { throw new Error("down"); }) };
    expect((await mailBrand(db)).name).toBe("Praxis LS");
  });

  test("the frame carries the logo, the primary on the rule and button, and a readable label", () => {
    const html = systemMailHtml({
      brand: { name: "Acme Freight", primary: "#0B1F3A", logo: "https://acme.app.test/logo.png" },
      heading: "Reset your password",
      action: { href: "https://acme.app.test/reset", label: "Reset password" },
    });
    expect(html).toContain('<img src="https://acme.app.test/logo.png" alt="Acme Freight"');
    // The strip across the top of the sheet, and the company's logo INSIDE the
    // sheet with the text (owner, 23/12/2026: "why is the logo just hanging").
    expect(html).toMatch(/<td height="6" bgcolor="#0B1F3A"/);
    expect(html.indexOf('bgcolor="#ffffff"')).toBeLessThan(html.indexOf("<img "));
    expect(html).toMatch(/<td bgcolor="#0B1F3A"[\s\S]*?color:#ffffff/);
    expect(html).not.toContain("#F5821F");
  });

  test("the reset email's subject and words name the company", async () => {
    jest.resetModules();
    const sent = [];
    jest.doMock("../../src/services/email.service", () => ({ send: jest.fn(async (_c, m) => { sent.push(m); }) }));
    jest.doMock("../../src/services/mail-brand", () => ({
      mailBrand: jest.fn(async () => ({ name: "Acme Freight", primary: "#0B1F3A", onPrimary: null, logo: null })),
    }));
    const userRepo = require("../../src/modules/security/app_user/app_user.repo");
    jest.spyOn(userRepo, "findByEmail").mockResolvedValue({ user_id: "u1", email: "marie@acme.test", full_name: "Marie Ngo", status: "ACTIVE" });
    jest.spyOn(userRepo, "invalidateUserResets").mockResolvedValue();
    jest.spyOn(userRepo, "createResetToken").mockResolvedValue();
    const svc = require("../../src/modules/security/app_user/app_user.service");
    await svc.requestPasswordReset({ query: jest.fn(async (sql) => ({ rows: /default_language/.test(sql) ? [{ default_language: "en" }] : [] })) }, { email: "marie@acme.test", origin: "https://acme.app.test" });
    expect(sent[0].subject).toBe("Reset your Acme Freight password");
    expect(sent[0].html).toContain("reset your Acme Freight password");
    expect(sent[0].html).not.toContain("Praxis LS");
    expect(sent[0].text).toContain("Acme Freight");
  });
});
