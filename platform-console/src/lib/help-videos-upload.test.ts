import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, helpVideos, helpMediaUrl, PIECE_ANSWER_MS, PIECE_STALL_MS, PIECE_TRIES, session } from "./api";

/**
 * A help video goes up in pieces (doc/HELP_CENTER.md §7.3): open the file, PUT
 * each piece as raw bytes in order, then ask the server to check it. Only the
 * network is replaced, so the paths, methods and bodies are what the API gets.
 * The JSON calls go through fetch; a piece goes through XMLHttpRequest, the only
 * way a browser reports the bytes of an upload as they leave.
 */
type Call = { url: string; method: string; type: string | null; size: number | null; body: unknown };
let calls: Call[] = [];

/** What the next send of a piece meets: it arrives, the line drops, it hangs, or the server answers this. */
type Fate = "ok" | "drop" | "stall" | "hang-after-send" | { status: number; error?: { code: string; message: string } };
let fates: Fate[] = [];

class FakeXhr {
  status = 0;
  responseText = "";
  upload: { onprogress: ((e: { loaded: number }) => void) | null; onload: (() => void) | null } = { onprogress: null, onload: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  private url = "";
  private headers: Record<string, string> = {};
  aborted = false;
  open(method: string, url: string) {
    this.url = url;
    calls.push({ url, method, type: null, size: null, body: null });
  }
  setRequestHeader(name: string, value: string) {
    this.headers[name] = value;
  }
  abort() {
    this.aborted = true;
  }
  send(body: Blob) {
    const call = calls[calls.length - 1];
    call.type = this.headers["Content-Type"] || null;
    call.size = body.size;
    const fate = fates.shift() ?? "ok";
    if (fate === "stall") return;
    queueMicrotask(() => {
      if (this.aborted) return;
      this.upload.onprogress?.({ loaded: Math.floor(body.size / 2) });
      if (fate === "drop") return this.onerror?.();
      this.upload.onprogress?.({ loaded: body.size });
      this.upload.onload?.();
      if (fate === "hang-after-send") return;
      if (fate === "ok") {
        this.status = 200;
        this.responseText = JSON.stringify({ data: { n: Number(this.url.split("/").pop()), received: body.size } });
      } else {
        this.status = fate.status;
        this.responseText = JSON.stringify({ error: fate.error || { code: "X", message: `status ${fate.status}` } });
      }
      this.onload?.();
    });
  }
}

beforeEach(() => {
  calls = [];
  fates = [];
  localStorage.setItem("praxis_pc_token", "t");
  vi.stubGlobal("XMLHttpRequest", FakeXhr);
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
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
});

const file = () => new File(["0123456789"], "intro.mp4", { type: "video/mp4" });
const send = (progress: number[] = [], signal = new AbortController().signal) =>
  helpVideos.uploadFile("intro", "r1", "video", file(), { onProgress: (p) => progress.push(p), signal });
const paths = () => calls.map((c) => `${c.method} ${c.url.replace(session.base, "")}`);

describe("uploading a help video's file", () => {
  it("opens it, sends its pieces in order as octet-stream, and has it checked", async () => {
    const progress: number[] = [];
    const out = await send(progress);

    expect(paths()).toEqual([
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
    expect(out).toEqual({ kind: "video", bytes: 10, duration: 1 });
    expect(progress[progress.length - 1]).toBe(100);
  });

  it("moves the bar while a piece is on its way, not only when it has arrived", async () => {
    // A 5 MB piece on a slow line took minutes, and the bar sat at 0 % the whole time.
    const progress: number[] = [];
    await send(progress);
    expect(progress).toContain(20); // half of the first piece: 2 of 10 bytes
    expect(progress).toEqual([...progress].sort((a, b) => a - b));
  });

  it("sends a piece again when the line drops, and finishes", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    fates = ["ok", "drop"];
    const done = send();
    await vi.advanceTimersByTimeAsync(2_000);
    await expect(done).resolves.toEqual({ kind: "video", bytes: 10, duration: 1 });
    expect(paths().filter((p) => p.endsWith("/pieces/2"))).toHaveLength(2);
  });

  it("gives up on a piece whose bytes stop moving, instead of waiting for ever", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    fates = ["stall"];
    const done = send();
    await vi.advanceTimersByTimeAsync(PIECE_STALL_MS + 2_000);
    await expect(done).resolves.toEqual({ kind: "video", bytes: 10, duration: 1 });
    expect(paths().filter((p) => p.endsWith("/pieces/1"))).toHaveLength(2);
  });

  it("gives up on an answer that never comes once the piece is sent", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    fates = ["hang-after-send"];
    const done = send();
    await vi.advanceTimersByTimeAsync(PIECE_ANSWER_MS + 2_000);
    await expect(done).resolves.toEqual({ kind: "video", bytes: 10, duration: 1 });
  });

  it("sends again when the proxy in front of the server fails", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    fates = [{ status: 502 }];
    const done = send();
    await vi.advanceTimersByTimeAsync(2_000);
    await expect(done).resolves.toEqual({ kind: "video", bytes: 10, duration: 1 });
  });

  it("stops after its tries with an error the screen can show, and a Retry", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    fates = Array.from({ length: PIECE_TRIES }, () => "drop" as const);
    const done = send().catch((e) => e);
    await vi.advanceTimersByTimeAsync(30_000);
    const err = await done;
    expect(err).toBeInstanceOf(ApiError);
    expect(err.code).toBe("PIECE_LOST");
    expect(err.message).toMatch(/press Retry/);
    expect(paths().filter((p) => p.endsWith("/pieces/1"))).toHaveLength(PIECE_TRIES);
  });

  it("does not resend a piece the server refused for what it is", async () => {
    fates = [{ status: 422, error: { code: "HELP_PIECE_SIZE", message: "Piece 1 should be 4 bytes." } }];
    const err = await send().catch((e) => e);
    expect(err.code).toBe("HELP_PIECE_SIZE");
    expect(paths().filter((p) => p.includes("/pieces/"))).toHaveLength(1);
  });

  it("stops at once when the person cancels", async () => {
    fates = ["stall"];
    const ctl = new AbortController();
    const done = send([], ctl.signal).catch((e) => e);
    await new Promise((r) => setTimeout(r, 0));
    ctl.abort();
    expect((await done).name).toBe("AbortError");
  });

  it("loads a ticketed file from the API's own origin", () => {
    expect(helpMediaUrl("/api/help-media/intro/video?ticket=x")).toBe(new URL(session.base).origin + "/api/help-media/intro/video?ticket=x");
  });
});
