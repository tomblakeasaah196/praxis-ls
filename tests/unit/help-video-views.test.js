"use strict";

/**
 * Who watched a training video (owner request, 16 Dec 2026; tenant migration 15400, MOD-81).
 *
 * Pins: recording is every reader's own and only on a video they may watch; a progress update on a
 * view that is not theirs is a 404; the Viewers list sits behind MOD-81 view; "not watched yet" holds
 * only active people who may watch the video, asked once per set of roles; and the SQL never lets the
 * seconds watched run ahead of the clock or a skip to the end count as finished.
 */

const fs = require("fs");
const path = require("path");

const mockViews = {
  open: jest.fn(),
  progress: jest.fn(),
  marksFor: jest.fn(),
  viewersOf: jest.fn(),
  activePeople: jest.fn(),
};
jest.mock("../../src/modules/help/help-video-views.repo", () => mockViews);

const mockVideos = {
  watchable: jest.fn(),
  publishedVideo: jest.fn(),
  mayWatch: jest.fn(),
};
jest.mock("../../src/modules/help/help-video.service", () => mockVideos);

const service = require("../../src/modules/help/help-video-views.service");

const root = path.resolve(__dirname, "../..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const manifest = { slug: "p2-support", title: { en: "Support", fr: "Support" }, duration: 247 };

beforeEach(() => jest.resetAllMocks());

describe("recording a view", () => {
  it("opens one only on a video the reader may watch, with the video's length", async () => {
    mockVideos.watchable.mockResolvedValue(manifest);
    mockViews.open.mockResolvedValue("view-1");
    const out = await service.open({}, { modules: [] }, "p2-support", "u1");
    expect(out).toEqual({ view_id: "view-1" });
    expect(mockViews.open).toHaveBeenCalledWith({}, { slug: "p2-support", userId: "u1", duration: 247 });
  });

  it("opens nothing when the reader may not watch it", async () => {
    mockVideos.watchable.mockRejectedValue(Object.assign(new Error("no"), { code: "HELP_VIDEO_NOT_FOUND" }));
    await expect(service.open({}, {}, "p2-support", "u1")).rejects.toMatchObject({ code: "HELP_VIDEO_NOT_FOUND" });
    expect(mockViews.open).not.toHaveBeenCalled();
  });

  it("is a 404 to move forward a view that is not the reader's", async () => {
    mockViews.progress.mockResolvedValue(null);
    await expect(service.progress({}, "p2-support", "view-1", "u2", { watched: 10, furthest: 10 })).rejects.toMatchObject({
      code: "HELP_VIDEO_NOT_FOUND",
      status: 404,
    });
    expect(mockViews.progress).toHaveBeenCalledWith({}, expect.objectContaining({ viewId: "view-1", slug: "p2-support", userId: "u2" }));
  });
});

describe("the Viewers list", () => {
  const person = (id, roles, extra = {}) => ({ user_id: id, name: id.toUpperCase(), avatar_ref: null, role_ids: roles, is_ceo: false, ...extra });

  it("lists viewers, and as not watched only the people who may watch it, asking once per set of roles", async () => {
    mockVideos.publishedVideo.mockResolvedValue(manifest);
    mockViews.viewersOf.mockResolvedValue([
      { user_id: "a", name: "A", avatar_ref: null, opens: 3, watched_seconds: 400, furthest_seconds: 300, finished: true, first_opened_at: "x", last_seen_at: "y" },
    ]);
    mockViews.activePeople.mockResolvedValue([
      person("a", ["ops"]),
      person("b", ["ops"]),
      person("c", ["finance"]),
      person("d", ["ops"]),
      person("boss", [], { is_ceo: true }),
    ]);
    const navAccess = jest.fn(async (p) => ({ who: p.is_ceo ? "ceo" : p.role_ids.join() }));
    mockVideos.mayWatch.mockImplementation((_m, a) => a.who !== "finance");

    const out = await service.viewers({}, "p2-support", navAccess);

    expect(out.viewers).toHaveLength(1);
    // Never further than the video is long.
    expect(out.viewers[0]).toMatchObject({ user_id: "a", opens: 3, watched_seconds: 400, furthest_seconds: 247, finished: true });
    expect(out.not_watched.map((p) => p.user_id)).toEqual(["b", "d", "boss"]);
    // ops (for b and d), finance, ceo: three questions for four people.
    expect(navAccess).toHaveBeenCalledTimes(3);
  });

  it("sits behind MOD-81 view, and recording does not", () => {
    const { router } = require("../../src/modules/help/help-video.routes");
    const videos = router.stack.find((l) => l.name === "router").handle;
    const route = (method, p) => videos.stack.find((l) => l.route && l.route.path === p && l.route.methods[method]).route;
    const gates = (r) => r.stack.map((l) => l.handle.moduleKey).filter(Boolean);
    expect(gates(route("get", "/:slug/viewers"))).toEqual(["MOD-81"]);
    expect(gates(route("post", "/:slug/views"))).toEqual([]);
    expect(gates(route("patch", "/:slug/views/:viewId"))).toEqual([]);
  });
});

describe("the SQL", () => {
  const repo = read("src/modules/help/help-video-views.repo.js");

  it("never lets the seconds watched run ahead of the time since the view opened", () => {
    expect(repo).toMatch(/LEAST\(GREATEST\(watched_seconds, \$4::int\), CEIL\(EXTRACT\(EPOCH FROM now\(\) - opened_at\)\)::int \+ 5\)/);
  });

  it("finishes at 90% only with half the video played, and never unfinishes", () => {
    expect(repo).toMatch(/next\.finished OR \(/);
    expect(repo).toMatch(/next\.watched \* 2 >= next\.duration/);
    expect(repo).toMatch(/next\.furthest \* 10 >= next\.duration \* 9/);
  });

  it("only moves the reader's own view of this video", () => {
    expect(repo).toMatch(/WHERE view_id = \$1 AND slug = \$2 AND user_id = \$3/);
  });

  it("counts active, unarchived people as not watched", () => {
    expect(repo).toMatch(/u\.status = 'ACTIVE' AND u\.archived_at IS NULL/);
  });
});

describe("the MOD-81 grant", () => {
  it("is catalogued under Monitor, named in both languages, and read by the Super Admin only", () => {
    const { moduleText } = require("../../packages/shared/data/modules");
    expect(moduleText("MOD-81").name).toBe("Help Center: Video Viewers");
    expect(read("migrations/platform/0145_help_video_viewers_module.sql")).toMatch(/\('MOD-81', 'monitor'/);
    for (const rel of ["migrations/tenant/15400_help_video_view.sql", "migrations/seeds/9099991_seed_help_video_viewers_permission.sql"]) {
      const sql = read(rel).split("-- DOWN")[0];
      expect(sql).toMatch(/'MOD-81', false, true, false, false, false/);
      expect(sql).toMatch(/WHERE r\.code = 'SUPER_ADMIN'/);
      expect(sql).toMatch(/ON CONFLICT \(role_id, module_key\) DO NOTHING/);
    }
  });
});
