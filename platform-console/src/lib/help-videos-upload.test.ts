import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { helpVideos, helpMediaUrl, session } from "./api";

/**
 * A help video goes up in pieces (doc/HELP_CENTER.md §7.3): open the file, PUT
 * each piece as raw bytes in order, then ask the server to check it. Only the
 * network is replaced, so the paths, methods and bodies are what the API gets.
 */
type Call = { url: string; method: string; type: string | null; size: number | null; body: unknown };
let calls: Call[] = [];

beforeEach(() => {
  calls = [];
  localStorage.setItem("praxis_pc_token", "t");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const headers = (init.headers || {}) as Record<string, string>;
      const body = init.body;
      calls.push({
        url,
        method: init.method || "GET",
        type: headers["Content-Type"] || null,
        size: body instanceof Blob ? body.size : null,
        body: typeof body === "string" ? JSON.parse(body) : null,
      });
      let data: unknown = {};
      if (url.endsWith("/uploads")) data = { upload_id: "u1", kind: "video", piece_bytes: 4, piece_count: 3 };
      if (url.endsWith("/finish")) data = { kind: "video", bytes: 10, duration: 1 };
      return new Response(JSON.stringify({ data }), { status: 200, headers: { "content-type": "application/json" } });
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("uploading a help video's file", () => {
  it("opens it, sends its pieces in order as octet-stream, and has it checked", async () => {
    const progress: number[] = [];
    const file = new File(["0123456789"], "intro.mp4", { type: "video/mp4" });
    const out = await helpVideos.uploadFile("intro", "r1", "video", file, { onProgress: (p) => progress.push(p), signal: new AbortController().signal });

    expect(calls.map((c) => `${c.method} ${c.url.replace(session.base, "")}`)).toEqual([
      "POST /help-videos/intro/revisions/r1/uploads",
      "PUT /help-videos/intro/uploads/u1/pieces/1",
      "PUT /help-videos/intro/uploads/u1/pieces/2",
      "PUT /help-videos/intro/uploads/u1/pieces/3",
      "POST /help-videos/intro/uploads/u1/finish",
    ]);
    expect(calls[0].body).toEqual({ kind: "video", bytes: 10, name: "intro.mp4" });
    expect(calls.slice(1, 4).map((c) => [c.type, c.size])).toEqual([
      ["application/octet-stream", 4],
      ["application/octet-stream", 4],
      ["application/octet-stream", 2],
    ]);
    expect(progress).toEqual([40, 80, 100]);
    expect(out).toEqual({ kind: "video", bytes: 10, duration: 1 });
  });

  it("loads a ticketed file from the API's own origin", () => {
    expect(helpMediaUrl("/api/help-media/intro/video?ticket=x")).toBe(new URL(session.base).origin + "/api/help-media/intro/video?ticket=x");
  });
});
