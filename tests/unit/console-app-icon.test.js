"use strict";

/**
 * The admin console's installed-app icon (admin.praxisls.com).
 *
 * On 3 Dec 2026 the owner installed the console on Windows and got an orange
 * square with a "P". The console's own manifest named the Praxis LS cube, but
 * nobody ever received it: the per-tenant PWA router (src/routes/pwa.js) is
 * mounted before the console in server.js and answered the admin host's
 * /manifest.webmanifest with the generic platform fallback, whose icon is a
 * monogram. Every file the console shipped was correct and every test was
 * green, because nothing asked what the admin HOST actually served.
 *
 * So the first block pins the routing, and the second pins that every icon the
 * console names exists, at the size it claims, and is the kind of picture its
 * platform needs (a maskable icon that survives a circle crop, a badge Android
 * can tint, an iOS icon with no transparency for iOS to paint black).
 */

const fs = require("fs");
const path = require("path");
const express = require("express");
const request = require("supertest");
const sharp = require("sharp");

const CONSOLE = path.resolve(__dirname, "../../platform-console");
const PUBLIC = path.join(CONSOLE, "public");

describe("the tenant PWA router stays off the admin host", () => {
  let app;

  beforeEach(() => {
    jest.resetModules();
    const real = jest.requireActual("../../src/config/env");
    jest.doMock("../../src/config/env", () => ({
      ...real,
      config: { ...real.config, PLATFORM_CONSOLE_HOST: "Admin.Praxis.test" },
    }));
    // No tenant on either host: the route's own fallback, which is exactly the
    // generic manifest the admin host used to get.
    jest.doMock("../../src/middleware/host-tenent-resolver", () => ({
      hostTenantResolver: (req, _res, next) => {
        req.tenant = null;
        next();
      },
    }));
    const { router } = require("../../src/routes/pwa");
    app = express();
    app.use(router);
    // Stands in for the console's static files, mounted after it in server.js.
    app.use((req, res) => res.status(299).send(`console:${req.path}`));
  });

  afterEach(() => jest.resetModules());

  it.each(["/manifest.webmanifest", "/icons/app-icon-192.png", "/icons/app-icon-maskable-512.png"])(
    "leaves %s on the admin host to the console",
    async (url) => {
      const res = await request(app).get(url).set("Host", "admin.praxis.test");
      expect(res.status).toBe(299);
      expect(res.text).toBe(`console:${url}`);
    },
  );

  it("still serves a workspace host its manifest", async () => {
    const res = await request(app).get("/manifest.webmanifest").set("Host", "acme.praxis.test");
    expect(res.status).toBe(200);
    expect(res.type).toBe("application/manifest+json");
  });
});

describe("every icon the console names", () => {
  const viteConfig = fs.readFileSync(path.join(CONSOLE, "vite.config.ts"), "utf8");
  const indexHtml = fs.readFileSync(path.join(CONSOLE, "index.html"), "utf8");
  const pushHandler = fs.readFileSync(path.join(PUBLIC, "push-handler.js"), "utf8");
  const { ANY_SIZES, MASKABLE_SIZES } = require("../../scripts/generate-console-icons");

  const raw = async (file) => sharp(path.join(PUBLIC, file)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });

  it("lists the same 'any' sizes as the generator draws", () => {
    const m = viteConfig.match(/\.\.\.\[([\d,\s]+)\]\.map\(\(n\) => \(\{\s*src: `\/icons\/praxis-ls-\$\{n\}\.png`/);
    expect(m).not.toBeNull();
    expect(m[1].split(",").map((s) => Number(s.trim()))).toEqual(ANY_SIZES);
  });

  it("has every 'any' icon on disk at the size the manifest claims", async () => {
    for (const n of ANY_SIZES) {
      const meta = await sharp(path.join(PUBLIC, `icons/praxis-ls-${n}.png`)).metadata();
      expect([meta.width, meta.height]).toEqual([n, n]);
    }
  });

  it("has every literal icon path in the manifest, index.html and the alert handler on disk", () => {
    const literal = /["'](\/(?:icons\/[\w.-]+|favicon\.(?:svg|ico)))["']/g;
    const paths = new Set();
    for (const text of [viteConfig, indexHtml, pushHandler]) {
      for (const [, p] of text.matchAll(literal)) paths.add(p);
    }
    for (const n of MASKABLE_SIZES) expect(paths).toContain(`/icons/praxis-ls-maskable-${n}.png`);
    expect(paths).toContain("/favicon.svg");
    expect(paths).toContain("/icons/praxis-ls-badge-96.png");
    for (const p of paths) expect(fs.existsSync(path.join(PUBLIC, p))).toBe(true);
  });

  it("names the app the same everywhere (owner, 3 Dec 2026)", () => {
    expect(viteConfig).toMatch(/name: "Praxis LS Admin"/);
    expect(viteConfig).toMatch(/short_name: "Praxis LS Admin"/);
    expect(indexHtml).toMatch(/apple-mobile-web-app-title" content="Praxis LS Admin"/);
    expect(indexHtml).toMatch(/<title>Praxis LS Admin<\/title>/);
  });

  it("keeps the cube inside a maskable icon's safe circle, on an opaque ground", async () => {
    for (const n of MASKABLE_SIZES) {
      const { data, info } = await raw(`icons/praxis-ls-maskable-${n}.png`);
      const c = info.width / 2;
      const safe = info.width * 0.4;
      for (let y = 0; y < info.height; y += 1) {
        for (let x = 0; x < info.width; x += 1) {
          const i = (y * info.width + x) * 4;
          expect(data[i + 3]).toBe(255); // the launcher's crop never shows wallpaper
          if (Math.hypot(x + 0.5 - c, y + 0.5 - c) > safe) {
            // Outside the safe zone: plain white ground, no artwork to lose.
            expect(data[i] + data[i + 1] + data[i + 2]).toBe(765);
          }
        }
      }
    }
  });

  it("gives iOS an opaque touch icon and Android an alpha-only badge", async () => {
    const touch = await raw("icons/praxis-ls-apple-touch-180.png");
    expect(touch.info.width).toBe(180);
    for (let i = 3; i < touch.data.length; i += 4) expect(touch.data[i]).toBe(255);

    const badge = await raw("icons/praxis-ls-badge-96.png");
    expect(badge.info.width).toBe(96);
    let drawn = 0;
    for (let i = 0; i < badge.data.length; i += 4) {
      if (badge.data[i + 3] === 0) continue;
      drawn += 1;
      expect([badge.data[i], badge.data[i + 1], badge.data[i + 2]]).toEqual([255, 255, 255]);
    }
    expect(drawn).toBeGreaterThan(96 * 96 * 0.15); // a cube, not a speck
  });

  it("is the cube and not a monogram: grey faces and orange circuit at the centre", async () => {
    const { data, info } = await raw("icons/praxis-ls-512.png");
    let grey = 0;
    let orange = 0;
    for (let i = 0; i < data.length; i += 4) {
      const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
      if (Math.abs(r - 0x71) < 6 && Math.abs(g - 0x72) < 6 && Math.abs(b - 0x78) < 6) grey += 1;
      if (r > 230 && g < 110 && b < 40) orange += 1;
    }
    const area = info.width * info.height;
    expect(grey / area).toBeGreaterThan(0.1); // 13% as drawn
    expect(orange / area).toBeGreaterThan(0.005);
    // The old placeholder was an orange tile: its corner pixel was orange.
    expect(data[3]).toBe(0);
  });
});
