"use strict";
/**
 * The Help Center's video library (doc/HELP_CENTER.md §7, PR 2): the storage service's ranged read and
 * pieces, the file checks, the reader gate, HTTP ranges, and the whole life of a video through the real
 * routers: uploaded in pieces, checked, published, streamed, replaced in place, and hidden when a
 * release changes its length (Needs New File).
 *
 * The repo is an in-memory stand-in (the platform database is not in the unit run); storage is the
 * real local driver in a temporary folder.
 */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const express = require("express");
const request = require("supertest");

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "help-video-"));
const STORE = path.join(TMP, "store");
const VIDEOS = path.join(TMP, "videos");
fs.mkdirSync(VIDEOS, { recursive: true });
process.env.HELP_VIDEOS_DIR = VIDEOS;
process.env.STORAGE_LOCAL_PATH = STORE;

/* ── the platform tables, in memory ── */
jest.mock("../../src/modules/help/help-video.repo", () => {
  const { randomUUID } = require("node:crypto");
  const db = { videos: new Map(), revisions: new Map(), uploads: new Map(), audit: [] };
  const withCurrent = (v) => (v ? { ...v, current: v.revision_id ? { ...db.revisions.get(v.revision_id) } : null } : null);
  return {
    __db: db,
    listVideos: async () => [...db.videos.values()].map((v) => ({ ...withCurrent(v), uploading: [...db.uploads.values()].some((u) => u.slug === v.slug && !u.finished_at) })),
    getVideo: async (slug) => withCurrent(db.videos.get(slug)),
    ensureVideo: async (slug) => {
      if (!db.videos.has(slug)) db.videos.set(slug, { slug, state: "draft", revision_id: null, uploaded_at: null, published_at: null });
    },
    createRevision: async (slug, by) => {
      const r = { revision_id: randomUUID(), slug, complete_at: null, duration_ms: null, created_by: by, created_at: new Date() };
      db.revisions.set(r.revision_id, r);
      return r;
    },
    getRevision: async (slug, id) => {
      const r = db.revisions.get(id);
      return r && r.slug === slug ? { ...r } : null;
    },
    otherRevisions: async (slug, keep) => [...db.revisions.values()].filter((r) => r.slug === slug && r.revision_id !== keep).map((r) => ({ ...r })),
    deleteRevisions: async (ids) => ids.forEach((id) => db.revisions.delete(id)),
    setRevisionFile: async (id, kind, { key, bytes, seconds, type }) => {
      const r = db.revisions.get(id);
      r[`${kind}_key`] = key;
      r[`${kind}_bytes`] = bytes;
      if (kind === "video") r.duration_ms = Math.round(seconds * 1000);
      if (kind === "poster") r.poster_type = type;
    },
    completeRevision: async (id) => {
      db.revisions.get(id).complete_at = new Date();
    },
    setCurrent: async (slug, id) => {
      Object.assign(db.videos.get(slug), { revision_id: id, uploaded_at: new Date() });
    },
    setState: async (slug, state) => {
      const v = db.videos.get(slug);
      if (!v) return false;
      v.state = state;
      if (state === "published") v.published_at = new Date();
      return true;
    },
    deleteVideo: async (slug) => {
      db.videos.delete(slug);
      for (const [id, r] of db.revisions) if (r.slug === slug) db.revisions.delete(id);
    },
    uploadFor: async (rev, kind) => [...db.uploads.values()].find((u) => u.revision_id === rev && u.kind === kind) || null,
    createUpload: async (u) => {
      const row = { upload_id: randomUUID(), revision_id: u.revisionId, slug: u.slug, kind: u.kind, storage_key: u.key, multipart_id: u.multipartId,
        total_bytes: u.totalBytes, piece_bytes: u.pieceBytes, piece_count: u.pieceCount, pieces: {}, started_at: new Date(), finished_at: null };
      db.uploads.set(row.upload_id, row);
      return row;
    },
    getUpload: async (slug, id) => {
      const u = db.uploads.get(id);
      return u && u.slug === slug ? { ...u, pieces: { ...u.pieces } } : null;
    },
    recordPiece: async (id, n, etag) => {
      db.uploads.get(id).pieces[String(n)] = etag;
    },
    finishUpload: async (id) => {
      db.uploads.get(id).finished_at = new Date();
    },
    deleteUpload: async (id) => db.uploads.delete(id),
    staleUploads: async (hours) => [...db.uploads.values()].filter((u) => !u.finished_at && Date.now() - u.started_at.getTime() > hours * 3600e3),
    staleRevisions: async (hours) => [...db.revisions.values()].filter((r) => !r.complete_at && Date.now() - r.created_at.getTime() > hours * 3600e3
      && ![...db.videos.values()].some((v) => v.revision_id === r.revision_id)),
    audit: async (...a) => db.audit.push(a),
    tx: async (fn) => fn(null),
  };
});

/* ── who is asking ── */
jest.mock("../../src/middleware/auth", () => ({
  authMiddleware: (req, _res, next) => {
    const who = req.headers["x-test-user"];
    if (!who) {
      const { AppError } = require("../../src/utils/errors");
      return next(new AppError("AUTH_REQUIRED", "Authorization header missing", 401));
    }
    req.user = { user_id: who, role_ids: [], is_ceo: false };
    req.identityDb = (fn) => fn({});
    return next();
  },
}));
const GRANTS = { finance: ["MOD-51"], ops: [] };
jest.mock("../../src/modules/security/permission/permission.service", () => ({
  navAccess: async (_c, user) => ({ modules: (user.user_id === "finance" ? ["MOD-51"] : []), isCeo: false }),
}));

/* ── the module catalogue the console's folders are placed with (platform DB, not in the unit run) ── */
jest.mock("../../src/modules/catalogue/catalogue.repo", () => ({
  listModules: async () => {
    const seed = require("../../client/src/app/layout/seed-access.fixture.json").CEO;
    return seed.groups.flatMap((g) => seed.byGroup[g].map((m) => ({ module_key: m, group_key: g, name: m })));
  },
}));

const repo = require("../../src/modules/help/help-video.repo");
const storage = require("../../src/services/storage.service");
const files = require("../../src/modules/help/help-video.files");
const gate = require("../../src/modules/help/help-access");
const { routeAccess } = require("@praxis/shared");
const manifests = require("../../src/modules/help/help-video.manifests");
const service = require("../../src/modules/help/help-video.service");
const { rangeOf } = require("../../src/modules/help/help-video.controller");
const routes = require("../../src/modules/help/help-video.routes");

/* ── fixtures ── */

/** A minimal MP4: ftyp, an mdat of `pad` bytes, then moov/mvhd with the length (moov at the END, as without +faststart). */
function mp4(seconds, pad = 1000) {
  const ftyp = Buffer.alloc(20);
  ftyp.writeUInt32BE(20, 0);
  ftyp.write("ftypisom", 4, "latin1");
  ftyp.writeUInt32BE(0x200, 12);
  ftyp.write("isom", 16, "latin1");
  const mdat = Buffer.alloc(8 + pad, 7);
  mdat.writeUInt32BE(8 + pad, 0);
  mdat.write("mdat", 4, "latin1");
  const mvhd = Buffer.alloc(108);
  mvhd.writeUInt32BE(108, 0);
  mvhd.write("mvhd", 4, "latin1");
  mvhd.writeUInt32BE(1000, 20); // timescale (version 0: after version/flags, creation, modification)
  mvhd.writeUInt32BE(Math.round(seconds * 1000), 24);
  const moov = Buffer.concat([Buffer.from([0, 0, 0, 116]), Buffer.from("moov", "latin1"), mvhd]);
  return Buffer.concat([ftyp, mdat, moov]);
}
const VTT = Buffer.from("WEBVTT\n\n1\n00:00:00.350 --> 00:00:03.100\nHello.\n");
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(60, 1)]);

function manifest(slug, { duration = 40, audience = "all", routes: r = ["/"] } = {}) {
  return {
    schema: 1, slug, title: { fr: "Essai", en: "Trial" }, series: "Introduction", part: 1, parts: 1, voice: "fr", duration,
    file: `${slug}.mp4`, captions: { en: `${slug}.en.vtt`, fr: `${slug}.fr.vtt` }, poster: `${slug}.jpg`,
    ...(audience ? { audience } : {}),
    routes: r,
    chapters: [{ n: 1, title: { fr: "Un", en: "One" }, start: 0, end: duration }],
    cues: [{ start: 0.35, end: 3, chapter: 1, route: r[0] || null, fr: "Bonjour.", en: "Hello." }],
  };
}
function ship(...ms) {
  for (const f of fs.readdirSync(VIDEOS)) fs.unlinkSync(path.join(VIDEOS, f));
  for (const m of ms) fs.writeFileSync(path.join(VIDEOS, `${m.slug}.json`), JSON.stringify(m));
  manifests.reset();
}

const STAFF = { platform_user_id: "00000000-0000-4000-8000-000000000001", role: "PLATFORM_SUPPORT" };

function app({ caps = ["help.read", "help.write"] } = {}) {
  const a = express();
  a.use(express.json());
  // help.routes.js signs the reader in, then mounts this router below /help.
  a.use("/api/tenant/help", require("../../src/middleware/auth").authMiddleware, routes.router);
  a.use("/api/platform/help-videos", (req, _res, next) => {
    req.platformUser = STAFF;
    req.platformCaps = new Set(caps);
    next();
  }, routes.platformRouter);
  a.use("/api/help-media", routes.mediaRouter);
  a.use((err, _req, res, _next) => res.status(err.status || 500).json({ error: { code: err.code, message: err.message } }));
  return a;
}

/** Upload one revision's four files through the routes, the MP4 in pieces. */
async function uploadAll(a, slug, { seconds = 40, pieceBytes } = {}) {
  const base = `/api/platform/help-videos/${slug}`;
  const rev = (await request(a).post(`${base}/revisions`).expect(201)).body.data;
  const send = async (kind, bytes) => {
    const up = (await request(a).post(`${base}/revisions/${rev.revision_id}/uploads`).send({ kind, bytes: bytes.length }).expect(201)).body.data;
    for (let n = 1; n <= up.piece_count; n++) {
      const piece = bytes.subarray((n - 1) * up.piece_bytes, n * up.piece_bytes);
      await request(a).put(`${base}/uploads/${up.upload_id}/pieces/${n}`).set("Content-Type", "application/octet-stream").send(piece).expect(200);
    }
    return request(a).post(`${base}/uploads/${up.upload_id}/finish`);
  };
  void pieceBytes;
  const video = mp4(seconds, 12 * 1024 * 1024); // three pieces of 5 MiB
  const results = {
    video: await send("video", video),
    captions_en: await send("captions_en", VTT),
    captions_fr: await send("captions_fr", VTT),
    poster: await send("poster", JPEG),
  };
  return { rev, results, finish: () => request(a).post(`${base}/revisions/${rev.revision_id}/finish`) };
}

/** The files stored under a folder of the store (the local driver leaves empty folders, which hold nothing). */
function filesIn(...parts) {
  const dir = path.join(STORE, ...parts);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? filesIn(...parts, e.name) : [e.name]));
}

afterAll(() => fs.rmSync(TMP, { recursive: true, force: true }));
beforeEach(() => {
  repo.__db.videos.clear();
  repo.__db.revisions.clear();
  repo.__db.uploads.clear();
  repo.__db.audit.length = 0;
});

/* ── storage ── */

describe("the storage service's ranged read and pieces (local driver)", () => {
  it("reads exactly the bytes a range names, and says how big a file is", async () => {
    await storage.put(Buffer.from("0123456789"), { key: "t/range.bin" });
    const chunks = [];
    for await (const c of await storage.getRange("t/range.bin", 2, 5)) chunks.push(c);
    expect(Buffer.concat(chunks).toString()).toBe("2345");
    expect(await storage.stat("t/range.bin")).toEqual({ size: 10 });
    expect(await storage.stat("t/none.bin")).toBeNull();
  });

  it("joins pieces in their order, whatever order they arrived in, and leaves nothing behind", async () => {
    const id = await storage.multipart.create("t/joined.bin", "application/octet-stream");
    await storage.multipart.putPart("t/joined.bin", id, 2, Buffer.from("world"));
    await storage.multipart.putPart("t/joined.bin", id, 1, Buffer.from("hello "));
    expect(await storage.stat("t/joined.bin")).toBeNull();
    const out = await storage.multipart.complete("t/joined.bin", id, [{ n: 2 }, { n: 1 }]);
    expect(out.size).toBe(11);
    expect((await storage.get("t/joined.bin")).toString()).toBe("hello world");
    expect(fs.existsSync(path.join(STORE, "multipart", id))).toBe(false);
  });

  it("refuses a traversal in the key or the upload id, and aborts cleanly", async () => {
    await expect(storage.multipart.create("../x", "a")).rejects.toMatchObject({ code: "BAD_STORAGE_KEY" });
    await expect(storage.multipart.putPart("t/x", "../../etc", 1, Buffer.from("x"))).rejects.toMatchObject({ code: "BAD_STORAGE_KEY" });
    const id = await storage.multipart.create("t/aborted.bin", "a");
    await storage.multipart.putPart("t/aborted.bin", id, 1, Buffer.from("x"));
    await storage.multipart.abort("t/aborted.bin", id);
    expect(fs.existsSync(path.join(STORE, "multipart", id))).toBe(false);
  });
});

/* ── the file checks ── */

describe("what the four files must contain", () => {
  const reader = (buf) => async (a, b) => buf.subarray(a, b + 1);

  it("reads an MP4's length from mvhd, even with moov at the end", async () => {
    const buf = mp4(499.2, 50000);
    expect(await files.mp4Duration(reader(buf), buf.length)).toEqual({ seconds: 499.2 });
  });

  it("refuses a file that is not an MP4, or one cut short before its index", async () => {
    const notMp4 = Buffer.from("not a video at all, just text");
    expect((await files.mp4Duration(reader(notMp4), notMp4.length)).error).toMatch(/ftyp/);
    const cut = mp4(10).subarray(0, 1028);
    expect((await files.mp4Duration(reader(cut), cut.length)).error).toMatch(/moov/);
  });

  it("knows WebVTT from SubRip, and a poster by its first bytes", () => {
    expect(files.isVtt(VTT)).toBe(true);
    expect(files.isVtt(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), VTT]))).toBe(true);
    expect(files.isVtt(Buffer.from("1\n00:00:00,350 --> 00:00:03,100\nHello.\n"))).toBe(false);
    expect(files.imageType(JPEG)).toBe("image/jpeg");
    expect(files.imageType(Buffer.from("RIFF0000WEBPVP8 "))).toBe("image/webp");
    expect(files.imageType(Buffer.from("GIF89a"))).toBeNull();
  });
});

/* ── the reader gate ── */

describe("who may open a video's routes (the Help Center's one gate, PR 1's twin)", () => {
  it("needs the module of a registered route, opens an ungated one, and opens a hub through its sections", () => {
    const model = gate.routeModel();
    const modules = (route) => routeAccess.gatingModulesForPath(model, route);
    expect(modules("/help")).toEqual([]);
    // The Invoices page opens on its own module or its Ageing view's (MOD-52);
    // an invoice on its own needs Invoices.
    expect(modules("/billing/invoices")).toEqual(["MOD-51", "MOD-52"]);
    const fin = modules("/billing/invoices/8f2c");
    expect(fin).toEqual(["MOD-51"]);
    expect(gate.canOpen({ modules: fin, isCeo: false }, "/billing/invoices")).toBe(true);
    expect(gate.canOpen({ modules: [], isCeo: false }, "/billing/invoices")).toBe(false);
    expect(gate.canOpen({ modules: [], isCeo: true }, "/billing/invoices")).toBe(true);
    // The Billing hub opens through any of its sections, as the ribbon's does.
    expect(gate.canOpen({ modules: fin, isCeo: false }, "/billing")).toBe(true);
    // Unregistered and in no area: open, as the client decides.
    expect(gate.canOpen({ modules: [], isCeo: false }, "/no-such-place")).toBe(true);
  });

  it("answers a video's routes exactly as the route twin does, so the guide and the videos have one gate", () => {
    const m = { audience: undefined, routes: ["/billing/invoices"] };
    const reader = { modules: routeAccess.gatingModulesForPath(gate.routeModel(), "/billing/invoices"), isCeo: false };
    expect(gate.mayWatch(reader, m)).toBe(routeAccess.canOpenRoute(reader, "/billing/invoices", gate.routeModel()));
    expect(gate.mayWatch({ modules: [], isCeo: false }, m)).toBe(false);
    expect(gate.mayWatch({ modules: [], isCeo: false }, { ...m, audience: "all" })).toBe(true);
  });
});

/* ── HTTP ranges ── */

describe("ranges", () => {
  it("reads the three forms of a byte range and refuses one outside the file", () => {
    expect(rangeOf(undefined, 100)).toBeNull();
    expect(rangeOf("bytes=0-9", 100)).toEqual({ start: 0, end: 9 });
    expect(rangeOf("bytes=90-", 100)).toEqual({ start: 90, end: 99 });
    expect(rangeOf("bytes=-10", 100)).toEqual({ start: 90, end: 99 });
    expect(rangeOf("bytes=100-", 100)).toBe("unsatisfiable");
    expect(rangeOf("bytes=0-1,5-9", 100)).toBeNull();
    // A seek fetches a slice, never the rest of a large file.
    expect(rangeOf("bytes=0-", 100 * 1024 * 1024)).toEqual({ start: 0, end: 8 * 1024 * 1024 - 1 });
  });
});

/* ── a video's life, through the routes ── */

describe("a help video's life", () => {
  const FIN = routeAccess.gatingModulesForPath(gate.routeModel(), "/billing/invoices")[0];
  void GRANTS;

  it("is uploaded in pieces, checked, made current, published, and streamed to a reader with ranges", async () => {
    ship(manifest("intro"));
    const a = app();
    const list = (await request(a).get("/api/platform/help-videos").expect(200)).body.data;
    expect(list.map((v) => [v.slug, v.state])).toEqual([["intro", "none"]]);

    const { results, finish } = await uploadAll(a, "intro");
    for (const r of Object.values(results)) expect(r.status).toBe(200);
    expect(results.video.body.data.duration).toBe(40);
    const done = (await finish().expect(200)).body.data;
    expect(done.state).toBe("draft");

    // A draft is not a reader's.
    await request(a).get("/api/tenant/help/videos/intro").set("x-test-user", "ops").expect(404);
    expect((await request(a).get("/api/tenant/help/videos").set("x-test-user", "ops").expect(200)).body.data).toEqual([]);

    await request(a).patch("/api/platform/help-videos/intro").send({ state: "published" }).expect(200);
    const lib = (await request(a).get("/api/tenant/help/videos").set("x-test-user", "ops").expect(200)).body.data;
    expect(lib.map((v) => v.slug)).toEqual(["intro"]);

    const v = (await request(a).get("/api/tenant/help/videos/intro").set("x-test-user", "ops").expect(200)).body.data;
    expect(v.cues[0].fr).toBe("Bonjour.");
    const total = mp4(40, 12 * 1024 * 1024).length;
    const part = await request(a).get(v.media.video).set("Range", "bytes=0-19").expect(206);
    expect(part.headers["content-range"]).toBe(`bytes 0-19/${total}`);
    expect(part.headers["accept-ranges"]).toBe("bytes");
    expect(part.headers["content-type"]).toMatch(/video\/mp4/);
    expect(Buffer.from(part.body).toString("latin1", 4, 8)).toBe("ftyp");
    await request(a).get(v.media.video).set("Range", `bytes=${total}-`).expect(416);
    const cap = await request(a).get(v.media.captions.en).expect(200);
    expect(cap.text.startsWith("WEBVTT")).toBe(true);
    await request(a).get(v.media.poster).expect(200).expect("Content-Type", "image/jpeg");

    // The reader's own sign-in works too, without a ticket.
    await request(a).get("/api/tenant/help/videos/intro/stream").set("x-test-user", "ops").set("Range", "bytes=0-3").expect(206);
    // A ticket for one video opens nothing else.
    const ticket = new URL(v.media.video, "http://x").searchParams.get("ticket");
    await request(a).get(`/api/help-media/other/video?ticket=${encodeURIComponent(ticket)}`).expect(403);
    await request(a).get(`/api/help-media/intro/video?ticket=nonsense`).expect(403);
  });

  it("hides a video from a role that cannot open any of its routes: 404 for the player, 403 for the stream", async () => {
    ship(manifest("fin-1-journals", { audience: null, routes: ["/billing/invoices"] }));
    const a = app();
    await (await uploadAll(a, "fin-1-journals")).finish().expect(200);
    await request(a).patch("/api/platform/help-videos/fin-1-journals").send({ state: "published" }).expect(200);

    expect(FIN).toBe("MOD-51");
    await request(a).get("/api/tenant/help/videos/fin-1-journals").set("x-test-user", "ops").expect(404);
    await request(a).get("/api/tenant/help/videos/fin-1-journals/stream").set("x-test-user", "ops").expect(403);
    expect((await request(a).get("/api/tenant/help/videos").set("x-test-user", "ops").expect(200)).body.data).toEqual([]);
    // Finance sees it.
    const v = (await request(a).get("/api/tenant/help/videos/fin-1-journals").set("x-test-user", "finance").expect(200)).body.data;
    expect(v.cues[0].route).toBe("/billing/invoices");
    // No sign-in at all: refused before anything is read.
    await request(a).get("/api/tenant/help/videos/fin-1-journals").expect(401);
  });

  it("refuses a file of the wrong length, a renamed SubRip and a bad poster, on what they contain", async () => {
    ship(manifest("intro"));
    const a = app();
    const base = "/api/platform/help-videos/intro";
    const rev = (await request(a).post(`${base}/revisions`).expect(201)).body.data;
    const one = async (kind, bytes) => {
      const up = (await request(a).post(`${base}/revisions/${rev.revision_id}/uploads`).send({ kind, bytes: bytes.length }).expect(201)).body.data;
      await request(a).put(`${base}/uploads/${up.upload_id}/pieces/1`).set("Content-Type", "application/octet-stream").send(bytes).expect(200);
      return request(a).post(`${base}/uploads/${up.upload_id}/finish`);
    };
    const long = await one("video", mp4(45));
    expect(long.status).toBe(422);
    expect(long.body.error.message).toMatch(/00:45 .*manifest says 00:40/);
    expect((await one("captions_en", Buffer.from("1\n00:00:00,350 --> 00:00:03,100\nHi\n"))).status).toBe(422);
    expect((await one("poster", Buffer.from("GIF89a....."))).status).toBe(422);
    // Nothing refused stays in storage.
    expect(filesIn("help-videos", "intro", rev.revision_id)).toEqual([]);
    // And the revision cannot finish without its four files.
    const res = await request(a).post(`${base}/revisions/${rev.revision_id}/finish`).expect(422);
    expect(res.body.error.message).toMatch(/the MP4, the English captions, the French captions, the poster/);
  });

  it("checks every piece's size and refuses a file over its limit before a byte is sent", async () => {
    ship(manifest("intro"));
    const a = app();
    const base = "/api/platform/help-videos/intro";
    const rev = (await request(a).post(`${base}/revisions`).expect(201)).body.data;
    const big = await request(a).post(`${base}/revisions/${rev.revision_id}/uploads`).send({ kind: "video", bytes: 101 * 1024 * 1024 });
    expect(big.status).toBe(413);
    const up = (await request(a).post(`${base}/revisions/${rev.revision_id}/uploads`).send({ kind: "video", bytes: 6 * 1024 * 1024 }).expect(201)).body.data;
    expect(up.piece_count).toBe(2);
    await request(a).put(`${base}/uploads/${up.upload_id}/pieces/1`).set("Content-Type", "application/octet-stream").send(Buffer.alloc(100)).expect(422);
    await request(a).put(`${base}/uploads/${up.upload_id}/pieces/3`).set("Content-Type", "application/octet-stream").send(Buffer.alloc(100)).expect(422);
    const early = await request(a).post(`${base}/uploads/${up.upload_id}/finish`).expect(422);
    expect(early.body.error.message).toMatch(/Pieces 1, 2 have not arrived/);
  });

  it("replaces a published video in place: same slug, still published, the old files gone", async () => {
    ship(manifest("intro"));
    const a = app();
    const first = await uploadAll(a, "intro");
    await first.finish().expect(200);
    await request(a).patch("/api/platform/help-videos/intro").send({ state: "published" }).expect(200);

    const second = await uploadAll(a, "intro");
    const after = (await second.finish().expect(200)).body.data;
    expect(after.state).toBe("published");
    expect(after.file.revision_id).toBe(second.rev.revision_id);
    expect(filesIn("help-videos", "intro", first.rev.revision_id)).toEqual([]);
    expect(filesIn("help-videos", "intro", second.rev.revision_id).sort()).toEqual(["intro.en.vtt", "intro.fr.vtt", "intro.jpg", "intro.mp4"]);
    const v = (await request(a).get("/api/tenant/help/videos/intro").set("x-test-user", "ops").expect(200)).body.data;
    expect(v.media.video).toContain("/api/help-media/intro/video?ticket=");
    expect(repo.__db.audit.map((x) => x[1])).toEqual(["help_video.upload", "help_video.publish", "help_video.upload"]);
  });

  it("reads Needs New File when a release changes the manifest's length, and hides the video until a new file", async () => {
    ship(manifest("intro"));
    const a = app();
    await (await uploadAll(a, "intro")).finish().expect(200);
    await request(a).patch("/api/platform/help-videos/intro").send({ state: "published" }).expect(200);
    const v = (await request(a).get("/api/tenant/help/videos/intro").set("x-test-user", "ops").expect(200)).body.data;

    // The next release re-assembled the video: it is now 52 seconds.
    ship(manifest("intro", { duration: 52 }));
    const list = (await request(a).get("/api/platform/help-videos").expect(200)).body.data;
    expect(list[0].state).toBe("stale");
    await request(a).get("/api/tenant/help/videos/intro").set("x-test-user", "ops").expect(404);
    // A ticket issued before the release stops answering too.
    await request(a).get(v.media.video).expect(404);
    await request(a).patch("/api/platform/help-videos/intro").send({ state: "published" }).expect(409);

    await (await uploadAll(a, "intro", { seconds: 52 })).finish().expect(200);
    expect((await request(a).get("/api/platform/help-videos").expect(200)).body.data[0].state).toBe("published");
    await request(a).get("/api/tenant/help/videos/intro").set("x-test-user", "ops").expect(200);
  });

  it("unpublishes, previews a draft for staff only, and removes every file", async () => {
    ship(manifest("intro"));
    const a = app();
    const up = await uploadAll(a, "intro");
    await up.finish().expect(200);
    const preview = (await request(a).get("/api/platform/help-videos/intro/preview").expect(200)).body.data;
    expect(preview.state).toBe("draft");
    await request(a).get(preview.media.video).set("Range", "bytes=0-7").expect(206);

    await request(a).patch("/api/platform/help-videos/intro").send({ state: "published" }).expect(200);
    await request(a).patch("/api/platform/help-videos/intro").send({ state: "draft" }).expect(200);
    await request(a).get("/api/tenant/help/videos/intro").set("x-test-user", "ops").expect(404);

    await request(a).delete("/api/platform/help-videos/intro").expect(200);
    expect(filesIn("help-videos", "intro", up.rev.revision_id)).toEqual([]);
    await request(a).get(preview.media.video).expect(404);
    expect((await request(a).get("/api/platform/help-videos").expect(200)).body.data[0].state).toBe("none");
  });

  it("keeps staff without help.write to reading", async () => {
    ship(manifest("intro"));
    const a = app({ caps: ["help.read"] });
    await request(a).get("/api/platform/help-videos").expect(200);
    await request(a).post("/api/platform/help-videos/intro/revisions").expect(403);
    const none = app({ caps: [] });
    await request(none).get("/api/platform/help-videos").expect(403);
  });

  it("refuses an upload for a slug the release does not ship", async () => {
    ship(manifest("intro"));
    await request(app()).post("/api/platform/help-videos/not-shipped/revisions").expect(404);
  });

  it("purges an upload left unfinished for a day, with its revision", async () => {
    ship(manifest("intro"));
    const a = app();
    const base = "/api/platform/help-videos/intro";
    const rev = (await request(a).post(`${base}/revisions`).expect(201)).body.data;
    const up = (await request(a).post(`${base}/revisions/${rev.revision_id}/uploads`).send({ kind: "poster", bytes: JPEG.length }).expect(201)).body.data;
    await request(a).put(`${base}/uploads/${up.upload_id}/pieces/1`).set("Content-Type", "application/octet-stream").send(JPEG).expect(200);
    expect(await service.purge()).toEqual({ uploads: 0, revisions: 0 });
    repo.__db.uploads.get(up.upload_id).started_at = new Date(Date.now() - 25 * 3600e3);
    repo.__db.revisions.get(rev.revision_id).created_at = new Date(Date.now() - 25 * 3600e3);
    expect(await service.purge()).toEqual({ uploads: 1, revisions: 1 });
    expect(repo.__db.uploads.size).toBe(0);
  });
});

describe("the videos in folders (doc/HELP_CENTER.md §7.5)", () => {
  it("files a video in the module its lines are filmed on when no chapter links it, and sends a reader only the modules they can open", async () => {
    ship(manifest("intro"), manifest("fin-1-journals", { audience: null, routes: ["/billing/invoices"] }));
    const a = app();
    for (const slug of ["intro", "fin-1-journals"]) {
      const { finish } = await uploadAll(a, slug);
      await finish().expect(200);
      await request(a).patch(`/api/platform/help-videos/${slug}`).send({ state: "published" }).expect(200);
    }
    const fin = (await request(a).get("/api/tenant/help/videos").set("x-test-user", "finance").expect(200)).body.data;
    // Filmed on "/": the Control Tower, which this Finance reader cannot open. They keep the video (its
    // audience is everyone) but not that folder: a module they cannot open is never a folder (rule seven).
    expect(gate.canOpen({ modules: ["MOD-51"], isCeo: false }, "/")).toBe(false);
    expect(fin.map((v) => [v.slug, v.modules])).toEqual([["fin-1-journals", ["billing"]], ["intro", []]]);
    const ops = (await request(a).get("/api/tenant/help/videos").set("x-test-user", "ops").expect(200)).body.data;
    expect(ops.map((v) => [v.slug, v.modules])).toEqual([["intro", []]]);
    // The CEO's reader opens the Control Tower, so the folder is theirs.
    expect(service.readerModules({ modules: [], isCeo: true }, "intro")).toEqual(["tower"]);
  });

  it("shows the console every family and module, empty ones included, and where each video sits", async () => {
    ship(manifest("intro"), manifest("fin-1-journals", { audience: null, routes: ["/billing/invoices"] }));
    const a = app();
    const tree = (await request(a).get("/api/platform/help-videos/folders").expect(200)).body.data;
    expect(tree[0]).toEqual({ key: "start", label: "Getting Started", modules: [{ key: "start", label: "Getting Started", slugs: [] }] });
    const families = tree.map((f) => f.label);
    expect(families).toEqual(expect.arrayContaining(["Monitor", "Configure", "Empower", "Engage", "Fulfil", "Transact"]));
    const monitor = tree.find((f) => f.key === "monitor");
    expect(monitor.modules.find((m) => m.key === "tower")).toEqual({ key: "tower", label: "Control Tower", slugs: ["intro"] });
    const transact = tree.find((f) => f.key === "transact");
    expect(transact.modules.find((m) => m.key === "billing").slugs).toEqual(["fin-1-journals"]);
    // An empty module is still a folder here (decision 34).
    expect(tree.find((f) => f.key === "fulfill").modules.every((m) => m.slugs.length === 0)).toBe(true);
    const list = (await request(a).get("/api/platform/help-videos").expect(200)).body.data;
    expect(list.find((r) => r.slug === "intro").chapter_titles).toEqual([{ fr: "Un", en: "One" }]);
  });

  it("keeps the folders to staff who may read Help Videos", async () => {
    await request(app({ caps: [] })).get("/api/platform/help-videos/folders").expect(403);
  });
});

describe("folders from the chapters (packages/shared/guide/folders.js)", () => {
  const folders = require("@praxis/shared/guide/folders");
  const { parseChapter } = require("@praxis/shared/guide/parse");
  const { parseManifest } = require("@praxis/shared/guide/manifest");
  const ROOT = path.resolve(__dirname, "../..");
  const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

  it("files every committed video in the modules of the chapters that link it, a multi-module video in each", () => {
    const dir = path.join(ROOT, "doc/manual");
    const chapters = fs.readdirSync(dir).filter((f) => /^[a-z0-9-]+\.md$/.test(f) && f !== "README.md")
      .map((f) => parseChapter(read(`doc/manual/${f}`), { slug: f.slice(0, -3) }).chapter);
    const shipped = fs.readdirSync(path.join(dir, "videos")).map((f) => parseManifest(read(`doc/manual/videos/${f}`)).manifest);
    const mods = folders.videoModules({ chapters, manifests: shipped, model: gate.routeModel() });
    expect(mods.get("mt1-control-tower")).toEqual(["tower"]);
    expect(mods.get("mt2-support")).toEqual(["support"]);
    // Filmed on Finance, about Praxis AI: the chapter decides, not the screen.
    expect(mods.get("pa1-ask-from-any-screen")).toEqual(["ai"]);
    expect(mods.get("p1-first-steps")).toEqual(["start"]);
    expect(mods.get("p2-secure-sign-in")).toEqual(["start", "workspace"]);
    for (const m of shipped) expect(mods.get(m.slug).length).toBeGreaterThan(0);
  });

  it("finds a video link anywhere in a chapter, once", () => {
    const { chapter } = parseChapter("---\ntitle: T\narea: tower\n---\n\n## A {#a screen=/}\n\n1. Do it. [Watch](video:mt1-control-tower@00:05)\n\n[Again](video:mt1-control-tower@00:09)\n", { slug: "t" });
    expect(folders.videoLinksOf(chapter)).toEqual(["mt1-control-tower"]);
  });

  it("files a topic's video in each module the topic covers, and not in Getting Started", () => {
    const { chapter } = parseChapter("---\ntitle: T\nareas: hr, master\nsummary: S.\n---\n\n## A {#a}\n\n[Watch](video:cards@00:05)\n", { slug: "t" });
    const m = { slug: "cards", cues: [{ route: null }] };
    expect(folders.videoModules({ chapters: [chapter], manifests: [m], model: gate.routeModel() }).get("cards")).toEqual(["hr", "master"]);
  });

  it("files a video of title cards only, with no chapter, in Getting Started", () => {
    const model = gate.routeModel();
    const m = { slug: "cards", cues: [{ route: null }] };
    expect(folders.videoModules({ chapters: [], manifests: [m], model }).get("cards")).toEqual(["start"]);
  });
});
