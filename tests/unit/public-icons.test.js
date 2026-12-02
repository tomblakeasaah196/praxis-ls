"use strict";

/**
 * The tenant's icon, where a search engine looks for it.
 *
 * On 2 Dec 2026 Google and Bing showed a grey globe beside smartlsgroup.com:
 * the head carried no `<link rel="icon">` (the icon was painted by script,
 * which the favicon fetchers do not wait for), `/favicon.ico` answered the
 * not-found page, and the configured favicon was a 500 x 500 PNG, which is not
 * a side Google accepts (a multiple of 48). These pin the fix, and the rule
 * that matters most on a white-label product: no tenant's host is ever handed
 * the Praxis mark, and a tenant with no picture gets nothing at all.
 */

const sharp = require("sharp");
const express = require("express");
const request = require("supertest");

const mockHosts = {
  "smartlsgroup.com": { slug: "smartls", tenant_id: "t1", status: "LIVE", surface: "public", public_base: null },
  "smartls.praxisls.com": { slug: "smartls", tenant_id: "t1", status: "LIVE", surface: "erp", public_base: "/public" },
  "logo.test": { slug: "logoco", tenant_id: "t2", status: "LIVE", surface: "public", public_base: null },
  "bare.test": { slug: "bare", tenant_id: "t3", status: "LIVE", surface: "public", public_base: null },
  "thief.test": { slug: "thief", tenant_id: "t4", status: "LIVE", surface: "public", public_base: null },
  "broken.test": { slug: "broken", tenant_id: "t5", status: "LIVE", surface: "public", public_base: null },
  "vector.test": { slug: "vector", tenant_id: "t6", status: "LIVE", surface: "public", public_base: null },
};
const SMARTLS_FAVICON = "/media/tenant_smartls/branding/logo_ec4b7c2b37d4.png";
const mockBranding = {};
const mockFiles = {};
const mockReads = [];

jest.mock("../../src/services/tenant/registry.service", () => ({
  resolveByHost: async (host) => mockHosts[host] || null,
  withTenantConnection: async (meta, env, fn) =>
    fn({ slug: meta.slug, query: async () => ({ rows: [], rowCount: 0 }) }),
}));
jest.mock("../../src/modules/branding/branding.service", () => ({
  getBranding: async (client) => ({ ...(mockBranding[client.slug] || {}) }),
}));
jest.mock("../../src/services/storage.service", () => ({
  get: async (key) => {
    mockReads.push(key);
    if (!mockFiles[key]) throw new Error("no such object");
    return mockFiles[key];
  },
}));
jest.mock("../../src/config/logger", () => ({
  logger: { warn() {}, info() {}, error() {}, debug() {} },
}));

const head = require("../../src/shared/http/public-head");
const icons = require("../../src/shared/http/public-icons");
const { seoRoutes, SITE_ICON_PATHS } = require("../../src/shared/http/seo-routes");

const GREEN = { r: 18, g: 161, b: 80 };
const BLUE = { r: 30, g: 60, b: 200 };
const RED = { r: 200, g: 30, b: 40 };
// The Praxis monogram's ground (routes/pwa.js DEFAULTS.primary).
const PRAXIS_ORANGE = { r: 0xf5, g: 0x82, b: 0x1f };

/** A mark of one colour inside a transparent margin, as an uploaded logo is. */
const mark = (w, h, rgb, margin = 50) =>
  sharp({ create: { width: w, height: h, channels: 4, background: { ...rgb, alpha: 1 } } })
    .extend({ top: margin, bottom: margin, left: margin, right: margin, background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer();

const binary = (res, cb) => {
  const chunks = [];
  res.on("data", (c) => chunks.push(c));
  res.on("end", () => cb(null, Buffer.concat(chunks)));
};

function app({ servePublicWeb = false } = {}) {
  const a = express();
  a.get(SITE_ICON_PATHS, seoRoutes({ servePublicWeb }).siteIcon);
  // What answers when the icon route falls through: on a tenant's domain the
  // site's not-found page, elsewhere the workspace shell. Neither is an image.
  a.use((req, res) => res.status(404).type("html").send("<!doctype html><title>Not found</title>"));
  return a;
}

const get = (path, host, opts) =>
  request(app(opts)).get(path).set("Host", host).buffer(true).parse(binary);

/** The entries of an ICO file, each with the PNG it carries. */
function readIco(buf) {
  expect(buf.readUInt16LE(0)).toBe(0);
  expect(buf.readUInt16LE(2)).toBe(1);
  const out = [];
  for (let i = 0; i < buf.readUInt16LE(4); i++) {
    const o = 6 + i * 16;
    const len = buf.readUInt32LE(o + 8);
    const at = buf.readUInt32LE(o + 12);
    out.push({ side: buf.readUInt8(o) || 256, data: buf.subarray(at, at + len) });
  }
  return out;
}

async function centre(png) {
  const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
  const i = (Math.floor(info.height / 2) * info.width + Math.floor(info.width / 2)) * info.channels;
  return { r: data[i], g: data[i + 1], b: data[i + 2] };
}

beforeAll(async () => {
  mockFiles["tenant_smartls/branding/logo_ec4b7c2b37d4.png"] = await mark(400, 400, GREEN);
  mockFiles["tenant_logoco/branding/logo_aa11bb22cc33.png"] = await mark(600, 200, BLUE, 20);
  mockFiles["tenant_broken/branding/logo_dd44ee55ff66.png"] = Buffer.from("not an image");
  mockFiles["tenant_broken/branding/logo_0a1b2c3d4e5f.png"] = await mark(300, 300, BLUE);
  mockFiles["tenant_vector/branding/logo_9f8e7d6c5b4a.svg"] = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="11" fill="rgb(18,161,80)"/></svg>',
  );
});

beforeEach(() => {
  mockBranding.smartls = { faviconUrl: SMARTLS_FAVICON, logoUrl: "/media/tenant_smartls/branding/logo_wide.png" };
  mockBranding.logoco = { faviconUrl: null, logoUrl: "/media/tenant_logoco/branding/logo_aa11bb22cc33.png" };
  mockBranding.bare = { faviconUrl: null, logoUrl: null };
  // Pointed at another tenant's file: the lookup keeps to its own namespace.
  mockBranding.thief = { faviconUrl: SMARTLS_FAVICON, logoUrl: null };
  mockBranding.broken = {
    faviconUrl: "/media/tenant_broken/branding/logo_dd44ee55ff66.png",
    logoUrl: "/media/tenant_broken/branding/logo_0a1b2c3d4e5f.png",
  };
  mockBranding.vector = { faviconUrl: "/media/tenant_vector/branding/logo_9f8e7d6c5b4a.svg" };
  for (const h of Object.keys(mockHosts).concat("praxisls.com")) head.invalidateHost(h);
  icons.clearDrawn();
  mockReads.length = 0;
});

describe("the head links the tenant's icon", () => {
  test("a tenant with a favicon gets the three links, in the server's HTML", async () => {
    const tags = await head.headFor("smartlsgroup.com", "/", "https://smartlsgroup.com", "/");
    expect(tags).toContain('<link rel="icon" href="/favicon.ico" sizes="48x48" />');
    expect(tags).toContain('<link rel="icon" type="image/png" sizes="192x192" href="/favicon-192x192.png" />');
    expect(tags).toContain('<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png" />');
    // Every page, not only the home page.
    const about = await head.headFor("smartlsgroup.com", "/about", "https://smartlsgroup.com", "/");
    for (const l of icons.LINKS) expect(about).toContain(l);
  });

  test("a tenant with no favicon but a logo gets them too, drawn from the logo", async () => {
    const tags = await head.headFor("logo.test", "/", "https://logo.test", "/");
    for (const l of icons.LINKS) expect(tags).toContain(l);
  });

  test("a tenant with neither, and a host with no tenant, get no icon link at all", async () => {
    for (const host of ["bare.test", "thief.test", "praxisls.com"]) {
      const tags = await head.headFor(host, "/", "https://" + host, "/");
      expect({ host, links: tags.match(/rel="(icon|apple-touch-icon)"/g) }).toEqual({ host, links: null });
    }
  });

  test("the shell keeps one set of icon links once the head is applied", async () => {
    const shell = "<html><head><title>Praxis</title></head><body></body></html>";
    const html = head.applyHead(shell, await head.headFor("smartlsgroup.com", "/", "https://smartlsgroup.com", "/"));
    expect(html.match(/<link rel="icon"/g)).toHaveLength(2);
    expect(html.match(/<link rel="apple-touch-icon"/g)).toHaveLength(1);
    expect(html.indexOf("/favicon.ico")).toBeLessThan(html.indexOf("</head>"));
  });
});

describe("/favicon.ico on a tenant's domain", () => {
  test("is a 200 image/x-icon carrying 16, 32 and 48 px PNGs", async () => {
    const res = await get("/favicon.ico", "smartlsgroup.com");
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toMatch(/^image\/x-icon/);
    expect(res.headers["cache-control"]).toMatch(/public, max-age=\d+/);
    expect(res.headers.etag).toMatch(/^"icon-[0-9a-f]{16}"$/);
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    const entries = readIco(res.body);
    expect(entries.map((e) => e.side)).toEqual([16, 32, 48]);
    for (const e of entries) {
      const meta = await sharp(e.data).metadata();
      expect([meta.format, meta.width, meta.height]).toEqual(["png", e.side, e.side]);
    }
  });

  test("answers 304 to a crawler that already holds it", async () => {
    const first = await get("/favicon.ico", "smartlsgroup.com");
    const again = await request(app()).get("/favicon.ico").set("Host", "smartlsgroup.com").set("If-None-Match", first.headers.etag);
    expect(again.status).toBe(304);
  });
});

describe("the PNG icons", () => {
  test.each([
    ["/favicon-48x48.png", 48],
    ["/favicon-96x96.png", 96],
    ["/favicon-192x192.png", 192],
  ])("%s is a square whose side is a multiple of 48", async (path, side) => {
    const res = await get(path, "smartlsgroup.com");
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toMatch(/^image\/png/);
    const meta = await sharp(res.body).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual(["png", side, side]);
    expect(meta.width % 48).toBe(0);
  });

  test("the touch icon is 180 px and opaque, since iOS paints transparency black", async () => {
    for (const path of ["/apple-touch-icon.png", "/apple-touch-icon-precomposed.png"]) {
      const res = await get(path, "smartlsgroup.com");
      expect(res.status).toBe(200);
      const meta = await sharp(res.body).metadata();
      expect([meta.width, meta.height, meta.hasAlpha]).toEqual([180, 180, false]);
    }
  });

  test("the picture is the tenant's own favicon, never the Praxis monogram", async () => {
    const res = await get("/favicon-192x192.png", "smartlsgroup.com");
    const px = await centre(res.body);
    expect(px).toEqual(GREEN);
    expect(px).not.toEqual(PRAXIS_ORANGE);
  });

  test("a wide logo is drawn into a square when there is no favicon", async () => {
    const res = await get("/favicon-192x192.png", "logo.test");
    const meta = await sharp(res.body).metadata();
    expect([meta.width, meta.height]).toEqual([192, 192]);
    expect(await centre(res.body)).toEqual(BLUE);
  });

  test("a favicon that will not decode falls back to the logo", async () => {
    const res = await get("/favicon-48x48.png", "broken.test");
    expect(res.status).toBe(200);
    expect(await centre(res.body)).toEqual(BLUE);
  });

  test("an SVG favicon is drawn sharp at every size, not enlarged from 24 px", async () => {
    const res = await get("/favicon-192x192.png", "vector.test");
    const meta = await sharp(res.body).metadata();
    expect([meta.width, meta.height]).toEqual([192, 192]);
    expect(await centre(res.body)).toEqual(GREEN);
  });
});

describe("white label: nothing of anyone else's", () => {
  test("a tenant with no picture keeps its 404, at every icon address", async () => {
    for (const path of SITE_ICON_PATHS) {
      const res = await get(path, "bare.test");
      expect({ path, status: res.status, type: res.headers["content-type"] }).toEqual({
        path,
        status: 404,
        type: "text/html; charset=utf-8",
      });
    }
  });

  test("a favicon pointed at another tenant's file draws nothing and reads nothing", async () => {
    const res = await get("/favicon.ico", "thief.test");
    expect(res.status).toBe(404);
    expect(res.headers["content-type"]).toMatch(/^text\/html/);
    expect(mockReads).toEqual([]);
  });

  test("a host with no tenant (the platform's own) answers exactly as before", async () => {
    const res = await get("/favicon.ico", "praxisls.com", { servePublicWeb: true });
    expect(res.status).toBe(404);
    expect(res.headers["content-type"]).toMatch(/^text\/html/);
  });

  test("a workspace host is served the icon only where it also serves the site", async () => {
    const off = await get("/favicon.ico", "smartls.praxisls.com", { servePublicWeb: false });
    expect(off.status).toBe(404);
    const on = await get("/favicon.ico", "smartls.praxisls.com", { servePublicWeb: true });
    expect(on.status).toBe(200);
    expect(on.headers["content-type"]).toMatch(/^image\/x-icon/);
  });
});

describe("caching", () => {
  test("the picture is read and drawn once, not per request", async () => {
    await get("/favicon.ico", "smartlsgroup.com");
    await get("/favicon-192x192.png", "smartlsgroup.com");
    await get("/apple-touch-icon.png", "smartlsgroup.com");
    await head.headFor("smartlsgroup.com", "/", "https://smartlsgroup.com", "/");
    expect(mockReads).toEqual(["tenant_smartls/branding/logo_ec4b7c2b37d4.png"]);
  });

  test("a new favicon is served once the host's heads are invalidated", async () => {
    mockFiles["tenant_smartls/branding/logo_123456abcdef.png"] = await mark(400, 400, RED);
    const before = await get("/favicon-192x192.png", "smartlsgroup.com");
    mockBranding.smartls.faviconUrl = "/media/tenant_smartls/branding/logo_123456abcdef.png";
    // Remembered with the heads until they expire or are dropped.
    const cached = await get("/favicon-192x192.png", "smartlsgroup.com");
    expect(cached.headers.etag).toBe(before.headers.etag);
    head.invalidateHost("smartlsgroup.com");
    const after = await get("/favicon-192x192.png", "smartlsgroup.com");
    expect(after.headers.etag).not.toBe(before.headers.etag);
    expect(await centre(after.body)).toEqual(RED);
  });
});

describe("robots.txt", () => {
  test("blocks none of the icon addresses on a tenant's domain", () => {
    const txt = head.robots("https://smartlsgroup.com", true, "/", "smartlsgroup.com");
    expect(txt).toContain("Allow: /");
    const blocked = txt
      .split("\n")
      .filter((l) => l.startsWith("Disallow:"))
      .map((l) => l.slice("Disallow:".length).trim())
      .filter(Boolean);
    for (const path of SITE_ICON_PATHS) {
      expect({ path, blockedBy: blocked.filter((b) => path.startsWith(b)) }).toEqual({ path, blockedBy: [] });
    }
  });
});
