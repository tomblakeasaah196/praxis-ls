/**
 * Browser fault capture (audit 08/12/2026, owner's decision 2).
 *
 * Every test here names one gap the audit found and fails without the change
 * that closed it. The rule they hold: a failure on OUR side reaches
 * POST /api/client-errors; a person's own input, a refusal, a cancel, an
 * offline device and a paused paid service do not.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { ApiError, isNetworkError, tenant, uploadFile, UPLOAD_STALL_MS } from "./api-client";
import {
  BAD_RESPONSE,
  SERVICE_PAUSED,
  SERVICE_PAUSED_MESSAGE,
  TIMEOUT,
  faultSeverity,
  reportFailure,
  __resetFaultCapture,
} from "./fault-capture";
import { reportClientError, __resetClientErrorReporting } from "./error-reporting";
import {
  __resetConnectionForTests,
  getConnection,
  installConnectionMonitor,
  reportReachable,
  reportUnreachable,
} from "./connection";
import i18n from "./i18n";
import { errMsg } from "./use-resource";
import { makeQueryClient } from "./query-client";

/* ── capturing what was sent ─────────────────────────────────────────────── */

const beacon = vi.fn((_url: string, _body?: BodyInit | null) => true);

/** jsdom's Blob has no .text(); FileReader reads it. */
function readBlob(b: Blob): Promise<string> {
  return new Promise((done, fail) => {
    const r = new FileReader();
    r.onload = () => done(String(r.result));
    r.onerror = () => fail(r.error);
    r.readAsText(b);
  });
}

async function sent(): Promise<Array<Record<string, any>>> {
  const blobs = beacon.mock.calls.map((c) => c[1] as Blob);
  const texts = await Promise.all(blobs.map(readBlob));
  return texts.map((t) => JSON.parse(t));
}

const fetchMock = vi.fn();

function response(
  status: number,
  body: string,
  contentType = "application/json",
  extraHeaders: Record<string, string> = {},
): Response {
  const headers = new Headers({ "content-type": contentType, ...extraHeaders });
  const make = (): Response =>
    ({
      status,
      ok: status >= 200 && status < 300,
      statusText: "",
      headers,
      text: () => Promise.resolve(body),
      json: () => Promise.resolve(JSON.parse(body)),
      clone: () => make(),
    }) as unknown as Response;
  return make();
}

const html502 = "<html><head><title>502 Bad Gateway</title></head><body>nginx</body></html>";

const failure = (p: Promise<unknown>): Promise<any> => p.then(() => null, (e) => e);

beforeEach(() => {
  __resetClientErrorReporting();
  __resetFaultCapture();
  __resetConnectionForTests();
  beacon.mockClear();
  fetchMock.mockReset();
  Object.defineProperty(navigator, "sendBeacon", { value: beacon, configurable: true });
  Object.defineProperty(navigator, "onLine", { value: true, configurable: true });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  __resetConnectionForTests();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/* ── the rule ───────────────────────────────────────────────────────────── */

describe("whose fault is it", () => {
  it("reports a bug in our own code, an unreadable answer and a 5xx", () => {
    expect(faultSeverity(new TypeError("x is undefined"))).toBe("error");
    expect(faultSeverity(new ApiError(BAD_RESPONSE, "?", 200))).toBe("error");
    expect(faultSeverity(new ApiError("INTERNAL", "boom", 500))).toBe("notice");
    expect(faultSeverity(new ApiError(TIMEOUT, "slow", 0))).toBe("warning");
  });

  it("leaves out refusals, input mistakes, cancels, offline and a paused service", () => {
    for (const status of [400, 401, 403, 404, 409, 422, 429]) {
      expect(faultSeverity(new ApiError("X", "no", status))).toBeNull();
    }
    expect(faultSeverity(new ApiError("NETWORK_DOWN", "offline", 0))).toBeNull();
    expect(faultSeverity(new ApiError("UPLOAD_ABORTED", "cancelled", 0))).toBeNull();
    expect(faultSeverity(new ApiError(SERVICE_PAUSED, "paused", 424))).toBeNull();
    // Even if a proxy ever rewrote its status, the code keeps it calm.
    expect(faultSeverity(new ApiError(SERVICE_PAUSED, "paused", 503))).toBeNull();
    expect(isNetworkError(new ApiError(SERVICE_PAUSED, "paused", 503))).toBe(false);
    expect(faultSeverity(new DOMException("aborted", "AbortError"))).toBeNull();
    // A gateway status belongs to the unreachable spell's one report.
    expect(faultSeverity(new ApiError("ERROR", "bad gateway", 502))).toBeNull();
  });

  it("reports what the server wrote, whatever language its reader saw it in", async () => {
    await i18n.changeLanguage("fr");
    fetchMock.mockResolvedValue(response(500, JSON.stringify({ error: { code: "INTERNAL", message: "Entity not found." } })));
    const e = await failure(tenant("/entities/e-1"));
    await i18n.changeLanguage("en");
    expect(e.message).toBe("Entité introuvable.");
    expect((await sent())[0].detail.server_message).toBe("Entity not found.");
  });

  it("sends one report per error object, however many places see it", async () => {
    const e = new TypeError("Cannot read properties of undefined (reading 'map')");
    reportFailure(e, { where: "query" });
    reportFailure(e, { where: "errMsg" });
    errMsg(e);
    const out = await sent();
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ kind: "handled", severity: "error", surface: "tenant-app" });
    expect(out[0].detail.where).toBe("query");
  });
});

/* ── gap 2: the unguarded JSON parse ─────────────────────────────────────── */

describe("an HTML page where JSON was expected", () => {
  it("becomes BAD_RESPONSE with the real status, still a network error, and is recorded", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    fetchMock.mockResolvedValue(response(502, html502, "text/html"));
    const err = await failure(tenant("/clients"));
    expect(err).toBeInstanceOf(ApiError);
    expect(err.code).toBe(BAD_RESPONSE);
    expect(err.status).toBe(502);
    expect(err.message).not.toMatch(/Unexpected token/);
    expect(isNetworkError(err)).toBe(true);
    // Recorded in the unreachable spell, the ONE report for an outage, and
    // not as a fault of its own (owner's decision 16/12/2026, faults dbb44dfe
    // and 00507861: two requests caught by an update going live were filed
    // as two faults, past the 30 s rule).
    expect(getConnection().status).toBe("unreachable");
    expect(await sent()).toHaveLength(0);
    // A gateway page every few seconds for longer than a real outage: one report.
    for (let i = 0; i < 7; i++) {
      vi.setSystemTime(Date.now() + 5_000);
      await failure(tenant("/clients"));
    }
    fetchMock.mockResolvedValue(response(200, JSON.stringify({ data: [] })));
    await tenant("/clients");
    const out = await sent();
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ kind: "unreachable", message: "Server unreachable: gateway answered 502" });
    expect(out[0].detail.failed_requests).toBe(8);
  });

  it("is not a fault of its own when an update going live answers two screens at once", async () => {
    // Faults dbb44dfe and 00507861 (14/12/2026): Cloudflare's 502 page for
    // two requests in the same second, gone a moment later.
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    const cloudflare502 = '<!DOCTYPE html>\n<!--[if lt IE 7]> <html class="no-js ie6 oldie" lang="en-US"> <![endif]-->';
    fetchMock.mockResolvedValue(response(502, cloudflare502, "text/html"));
    await failure(tenant("/smartcomm/channels?limit=50"));
    await failure(tenant("/attendance/me?device=5f215bc4931d441695a5010c65be0fa6"));
    vi.setSystemTime(Date.now() + 4_000);
    fetchMock.mockResolvedValue(response(200, JSON.stringify({ data: [] })));
    await tenant("/smartcomm/channels?limit=50");
    expect(await sent()).toHaveLength(0);
    // The rule still holds for a gateway status with a readable body, and an
    // unreadable answer from a server that is up is still our fault.
    expect(faultSeverity(new ApiError(BAD_RESPONSE, "?", 502))).toBeNull();
    expect(faultSeverity(new ApiError(BAD_RESPONSE, "?", 521))).toBeNull();
    expect(faultSeverity(new ApiError(BAD_RESPONSE, "?", 200))).toBe("error");
  });

  it("from a server that is up (a 200 with HTML) is an error-level fault naming the call", async () => {
    fetchMock.mockResolvedValue(response(200, "<!doctype html><title>Praxis</title>", "text/html"));
    const err = await failure(tenant("/clients/4f1c2b8e-1111-4222-8333-944445555666"));
    expect(err.code).toBe(BAD_RESPONSE);
    const out = await sent();
    expect(out).toHaveLength(1);
    expect(out[0].severity).toBe("error");
    expect(out[0].message).toMatch(/^GET \/tenant\/clients\/.* failed: 200 unreadable answer$/);
  });

  it("treats Cloudflare's 52x as the connection, not as our bug", async () => {
    fetchMock.mockResolvedValue(response(521, "<html>Web server is down</html>", "text/html"));
    const err = await failure(tenant("/clients"));
    expect(isNetworkError(err)).toBe(true);
    expect(getConnection().status).toBe("unreachable");
  });
});

describe("a 5xx the server answered", () => {
  it("is recorded at notice with the endpoint and request id; a 4xx is not", async () => {
    fetchMock.mockResolvedValueOnce(
      response(500, JSON.stringify({ error: { code: "INTERNAL", message: "boom" } }), "application/json", {
        "X-Request-Id": "req-123",
      }),
    );
    await failure(tenant("/invoices", { method: "POST", body: {} }));
    fetchMock.mockResolvedValueOnce(
      response(422, JSON.stringify({ error: { code: "VALIDATION_ERROR", message: "name required" } })),
    );
    await failure(tenant("/invoices", { method: "POST", body: {} }));
    const out = await sent();
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ kind: "api", severity: "notice" });
    expect(out[0].detail).toMatchObject({ status: 500, method: "POST", path: "/tenant/invoices", request_id: "req-123" });
  });
});

/* ── decision 4: a paused paid service ───────────────────────────────────── */

describe("a paid service the server paused", () => {
  const paused = () =>
    response(
      424,
      JSON.stringify({
        error: {
          code: SERVICE_PAUSED,
          message: "Temporarily unavailable, we're on it.",
          details: { service: "ai", retryable: true, retry_after_s: 900 },
        },
      }),
      "application/json",
      { "Retry-After": "900" },
    );

  it("is not the connection screen, not queued, not reported, and reads calm", async () => {
    fetchMock.mockResolvedValue(paused());
    const err = await failure(tenant("/ai/ask", { method: "POST", body: {} }));
    expect(err.code).toBe(SERVICE_PAUSED);
    expect(isNetworkError(err)).toBe(false);
    expect(getConnection().status).toBe("online");
    expect(errMsg(err)).toBe(SERVICE_PAUSED_MESSAGE);
    expect(await sent()).toHaveLength(0);
  });
});

/* ── gap 1 and 4: screens that caught it and told nobody ─────────────────── */

describe("the query cache and errMsg", () => {
  it("report a bug thrown inside a query", async () => {
    const qc = makeQueryClient();
    await qc
      .fetchQuery({
        queryKey: ["tenant", "live", "/broken"],
        queryFn: () => {
          throw new TypeError("rows.map is not a function");
        },
        retry: false,
      })
      .catch(() => undefined /* @silent:teardown — the throw is the point of the test */);
    const out = await sent();
    expect(out).toHaveLength(1);
    expect(out[0].message).toBe("rows.map is not a function");
    expect(out[0].detail.where).toBe("query /broken");
  });

  it("errMsg's fallback reports what it used to turn into 'Something went wrong'", async () => {
    expect(errMsg(new RangeError("Invalid time value"))).toBe("Something went wrong.");
    const out = await sent();
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ name: "RangeError", severity: "error" });
  });

  it("errMsg hands back a sentence it already worded, and does not file the refusal behind it", async () => {
    // Fault 894f8047 (21/12/2026): Treasury passes useResource's `error`, which
    // is a sentence, back through errMsg. The person refused by the server read
    // "Something went wrong." and the refusal became a fault.
    const why = "Treasury balances are open to the people who keep the books. Ask an administrator if you need them.";
    const worded = errMsg(new ApiError("TREASURY_READ_DENIED", why, 403));
    expect(errMsg(worded)).toBe(why);
    expect(await sent()).toHaveLength(0);
  });

  it("errMsg does not report a person's own input mistake", async () => {
    errMsg(new ApiError("VALIDATION_ERROR", "bad", 422, { name: ["required"] }));
    expect(await sent()).toHaveLength(0);
  });
});

/* ── gap 8: unreachable spells ───────────────────────────────────────────── */

describe("an unreachable spell", () => {
  const look = (state: "visible" | "hidden") => {
    Object.defineProperty(document, "visibilityState", { value: state, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  };
  let uninstall = () => {};
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    uninstall = installConnectionMonitor();
  });
  afterEach(() => {
    uninstall();
    Reflect.deleteProperty(document, "visibilityState");
  });

  it("is reported once, on recovery, with how long it lasted and the last status", async () => {
    // A real outage: the app's own probe asks every few seconds, and nginx
    // answers for a server that does not.
    fetchMock.mockResolvedValue(response(504, html502, "text/html"));
    reportUnreachable(502);
    reportUnreachable(502);
    await vi.advanceTimersByTimeAsync(42_000);
    expect(getConnection().status).toBe("unreachable");
    fetchMock.mockResolvedValue(response(200, "{}"));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(getConnection().status).toBe("online");
    const out = await sent();
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ kind: "unreachable", severity: "warning", message: "Server unreachable: gateway answered 504" });
    // Up to the last failure, not up to when the app noticed it was over.
    expect(out[0].detail.duration_s).toBe(40);
    expect(out[0].detail.started_ms_ago).toBeGreaterThan(40_000);
    expect(out[0].detail.failed_requests).toBe(2);
  });

  it("is not reported for a phone put away and taken out again (fault 14fbebaa, 22/12/2026)", async () => {
    // Four minutes and fifteen failures on the clock, and the server was up:
    // a page nobody is looking at has its network and its timers slowed.
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    look("hidden");
    for (let i = 0; i < 15; i++) {
      reportUnreachable();
      await vi.advanceTimersByTimeAsync(16_000);
    }
    fetchMock.mockResolvedValue(response(200, "{}"));
    look("visible");
    await vi.advanceTimersByTimeAsync(100);
    expect(getConnection().status).toBe("online");
    expect(await sent()).toHaveLength(0);
  });

  it("is not reported for a laptop that slept through it", async () => {
    // Asleep, nothing runs and nothing says so: the clock alone jumps.
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    reportUnreachable();
    await vi.advanceTimersByTimeAsync(5_000);
    vi.setSystemTime(Date.now() + 10 * 60_000);
    reportUnreachable();
    reportReachable();
    expect(await sent()).toHaveLength(0);
  });

  it("is not reported when it is only an update going live (8 s, fault 14fbebaa)", async () => {
    reportUnreachable();
    vi.setSystemTime(Date.now() + 8_000);
    reportReachable();
    expect(await sent()).toHaveLength(0);
  });

  it("is not reported when the device itself was offline", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    Object.defineProperty(navigator, "onLine", { value: false, configurable: true });
    reportUnreachable();
    Object.defineProperty(navigator, "onLine", { value: true, configurable: true });
    await vi.advanceTimersByTimeAsync(60_000);
    reportReachable();
    expect(await sent()).toHaveLength(0);
  });
});

/* ── gap 9: uploads ──────────────────────────────────────────────────────── */

class FakeXhr {
  static last: FakeXhr | null = null;
  status = 0;
  statusText = "";
  responseText = "";
  upload: { onprogress: ((e: ProgressEvent) => void) | null } = { onprogress: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  headers: Record<string, string> = {};
  constructor() {
    FakeXhr.last = this;
  }
  open() {}
  setRequestHeader() {}
  getResponseHeader(name: string) {
    return this.headers[name] ?? null;
  }
  send() {}
  abort() {
    this.onabort?.();
  }
  respond(status: number, text: string) {
    this.status = status;
    this.responseText = text;
    this.onload?.();
  }
}

describe("an upload", () => {
  beforeEach(() => {
    vi.stubGlobal("XMLHttpRequest", FakeXhr as unknown as typeof XMLHttpRequest);
  });

  it("that stops making progress is stopped with TIMEOUT and reported", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const p = failure(uploadFile("/files", new File(["x"], "scan.pdf")));
    vi.advanceTimersByTime(UPLOAD_STALL_MS + 1);
    const err = await p;
    expect(err.code).toBe(TIMEOUT);
    expect(err.message).toMatch(/stopped making progress/);
    const out = await sent();
    expect(out[0]).toMatchObject({ kind: "upload", severity: "warning" });
  });

  it("refused with an HTML 413 page says the file is too large instead of nothing", async () => {
    const p = failure(uploadFile("/files", new File(["x"], "scan.pdf")));
    FakeXhr.last!.respond(413, "<html><body>413 Request Entity Too Large</body></html>");
    const err = await p;
    expect(err.code).toBe(BAD_RESPONSE);
    expect(err.message).toBe("That file is too large for the server to accept.");
  });
});

/* ── reporter hygiene ────────────────────────────────────────────────────── */

describe("the reporter", () => {
  it("caps on a rolling window, so a tab left open all week finds its voice again", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    for (let i = 0; i < 40; i++) reportClientError({ kind: "handled", message: `distinct failure ${"x".repeat(i)}` });
    expect(beacon).toHaveBeenCalledTimes(30);
    vi.setSystemTime(Date.now() + 11 * 60_000);
    reportClientError({ kind: "handled", message: "the next morning" });
    expect(beacon).toHaveBeenCalledTimes(31);
  });

  it("names its surface on every report", async () => {
    reportClientError({ kind: "window", message: "boom" });
    expect((await sent())[0].surface).toBe("tenant-app");
  });
});

/* ── gap 5: the stale-chunk loop ─────────────────────────────────────────── */

describe("boot", () => {
  const main = readFileSync(resolve(__dirname, "../main.tsx"), "utf8");
  it("no longer clears the chunk-reload flag before any route has loaded", () => {
    expect(main).not.toMatch(/clearChunkReloadFlag\(\)/);
  });

  it("has an inline boot beacon in index.html that stands down for the real reporter", () => {
    const html = readFileSync(resolve(__dirname, "../../index.html"), "utf8");
    const head = html.slice(0, html.indexOf("</head>"));
    const firstScript = head.indexOf("<script");
    expect(head.indexOf("window.__praxisBootBeacon", firstScript)).toBeGreaterThan(firstScript);
    expect(head.indexOf("/api/client-errors", firstScript)).toBeGreaterThan(firstScript);
    // It is the FIRST inline script, so it hears every crash after it.
    expect(head.slice(firstScript, firstScript + 400)).toMatch(/var on = true/);
  });

  describe("when the app's own code does not download (fault f6ee223b, 22/12/2026)", () => {
    const html = readFileSync(resolve(__dirname, "../../index.html"), "utf8");
    const beaconScript = /<script>([\s\S]*?)<\/script>/.exec(html)![1];

    /** Load the page once: run the real inline script, then fail one <script>. */
    function boot(src: string, { store = window.sessionStorage as Pick<Storage, "getItem" | "setItem">, onLine = true } = {}) {
      const heard: Record<string, (e: unknown) => void> = {};
      const reload = vi.fn();
      const send = vi.fn((_url: string, _body: Blob) => true);
      new Function("addEventListener", "removeEventListener", "location", "navigator", "sessionStorage", "window", "setTimeout", beaconScript)(
        (name: string, f: (e: unknown) => void) => (heard[name] = f),
        () => {},
        { origin: "https://x", pathname: "/", href: "https://x/", reload },
        { onLine, sendBeacon: send },
        store,
        {},
        () => 0,
      );
      heard.error({ target: { tagName: "SCRIPT", src } });
      return { reload, send };
    }
    const MAIN = "https://x/assets/index-CBmmg9AR.js";
    beforeEach(() => sessionStorage.clear());

    it("reloads once instead of leaving a blank page, and reports only when that did not help", async () => {
      const first = boot(MAIN);
      expect(first.reload).toHaveBeenCalledTimes(1);
      expect(first.send).not.toHaveBeenCalled();
      const second = boot(MAIN);
      expect(second.reload).not.toHaveBeenCalled();
      expect(second.send).toHaveBeenCalledTimes(1);
      expect(JSON.parse(await readBlob(second.send.mock.calls[0][1]))).toMatchObject({
        name: "BootScriptLoadError",
        message: "An app script failed to load: /assets/index-CBmmg9AR.js",
      });
    });

    it("never reloads where it could not stop: no storage, no network, or someone else's script", () => {
      const refuses = { getItem: () => { throw new Error("private mode"); }, setItem: () => {} };
      expect(boot(MAIN, { store: refuses }).reload).not.toHaveBeenCalled();
      expect(boot(MAIN, { onLine: false }).reload).not.toHaveBeenCalled();
      expect(boot("https://elsewhere.example/assets/a.js").reload).not.toHaveBeenCalled();
    });
  });
});

/*
 * Fault 6189a3c4 (24/12/2026): "GET /tenant/maintenance failed: 500
 * INTERNAL_ERROR", from every open tab, for a database restart of seconds.
 */
describe("the server's database is away", () => {
  const away = (status: number) =>
    response(status, JSON.stringify({ error: { code: "DATABASE_UNAVAILABLE", message: "We cannot reach your data right now." } }));

  it("shows the connection screen and files nothing", async () => {
    fetchMock.mockResolvedValue(away(504));
    const err = await tenant("/maintenance").then(() => null, (e) => e);
    expect(isNetworkError(err)).toBe(true);
    expect(getConnection().status).toBe("unreachable");
    errMsg(err);
    expect(await sent()).toEqual([]);
  });

  it("tells the person to look before saving again when it may have been saved, and files nothing", async () => {
    fetchMock.mockResolvedValue(away(500));
    const err = await tenant("/things", { method: "POST", body: {} }).then(() => null, (e) => e);
    // Not a lost connection: the outbox must never send this one again by itself.
    expect(isNetworkError(err)).toBe(false);
    expect(faultSeverity(err)).toBeNull();
    expect(await sent()).toEqual([]);
  });
});
