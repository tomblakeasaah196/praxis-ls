/**
 * Call session (PR-1) — the wiring between server, socket and engine.
 *
 * The state machine itself is the BACKEND's (covered in
 * tests/unit/smartcomm-calls.test.js); what lives in THIS file is the tab's
 * half: a ring arrives, we buffer the offer that precedes the answer, we
 * hand the server the user's intent, and a terminal event from ANY writer
 * (this tab, the other tab, the sweep) lands the session in the row's state.
 * The fake socket and fake RTCPeerConnection are the whole world.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { FakePeerConnection, settle } from "@/test/fake-peer-connection";

// Everything the vi.mock factories need lives here: vitest hoists the
// factories above this file's consts, and they may only see hoisted values.
const W = vi.hoisted(() => {
  const ME = "11111111-1111-1111-1111-111111111111";
  const THEM = "22222222-2222-2222-2222-222222222222";
  const ICE = { iceServers: [{ urls: ["stun:stun.example.com:3478"] }], turnConfigured: false };
  const handlers: Record<string, Array<(p: unknown) => void>> = {};
  const calls: Array<[string, unknown]> = [];
  const socket = {
    on: (ev: string, fn: (p: unknown) => void) => {
      (handlers[ev] ||= []).push(fn);
    },
    off: () => {},
    emit: (ev: string, payload: unknown) => {
      calls.push([ev, payload]);
    },
    connected: true,
  };
  const row = (over: Record<string, unknown>) => ({
    call_id: "c1", group_id: "g1", caller_id: ME, callee_id: THEM,
    status: "RINGING", started_at: new Date().toISOString(), ...over,
  });
  // The api fakes are REPLACEABLE (not vi.fn — vi is not available inside
  // hoisted): a test swaps one to throw, the next test restores it.
  const api: Record<string, (id?: string) => Promise<Record<string, unknown>>> = {
    dialCall: async () => row({ ice: ICE }),
    acceptCall: async () => row({ status: "IN_CALL", connected_at: new Date().toISOString(), ice: ICE }),
    declineCall: async () => row({ status: "DECLINED", end_reason: "declined" }),
    hangupCall: async () => row({ status: "ENDED", end_reason: "hangup" }),
    reportCallFailure: async () => row({ status: "FAILED", end_reason: "ice_failed" }),
    getCall: async () => row({ status: "NO_ANSWER", end_reason: "no_answer" }),
    getRingingCalls: async () => [] as unknown as Record<string, unknown>,
    getCallTurn: async () => ICE,
  };
  const completes: Array<[string, unknown]> = [];
  const hits: Record<string, number> = {};
  return { ME, THEM, ICE, handlers, calls, socket, row, api, completes, hits, acceptOpts: undefined as unknown, failure: undefined as unknown };
});

vi.mock("@/lib/comms-socket", () => ({
  getCommsSocket: () => W.socket,
  disconnectCommsSocket: () => {},
  commsSocketReady: async () => true,
  onCommsSocketClosed: () => {},
  closeCallLine: () => {},
  renewCommsSocket: () => {},
}));

vi.mock("@/lib/smartcomm-api", async (importOriginal) => ({
  // The real module underneath, so the keep-alive uses the real URL helper.
  ...(await importOriginal<typeof import("@/lib/smartcomm-api")>()),
  dialCall: (id: string) => ((W.hits.dialCall = (W.hits.dialCall || 0) + 1), W.api.dialCall(id)),
  acceptCall: (id: string, opts?: unknown) => ((W.hits.acceptCall = (W.hits.acceptCall || 0) + 1), (W.acceptOpts = opts), W.api.acceptCall(id)),
  declineCall: (id: string) => ((W.hits.declineCall = (W.hits.declineCall || 0) + 1), W.api.declineCall(id)),
  hangupCall: (id: string) => ((W.hits.hangupCall = (W.hits.hangupCall || 0) + 1), W.api.hangupCall(id)),
  reportCallFailure: (id: string, failure?: unknown) => (
    (W.hits.reportCallFailure = (W.hits.reportCallFailure || 0) + 1),
    (W.failure = failure),
    W.api.reportCallFailure(id)
  ),
  getCall: (id: string) => W.api.getCall(id),
  getCallState: async (id: string) => ({ call_id: id, status: "IN_CALL" }),
  getCurrentCall: async () => null,
  reportCallAlive: async () => ({ recorded: true, status: "IN_CALL" }),
  getRingingCalls: () => W.api.getRingingCalls(),
  getCallTurn: (id: string) => W.api.getCallTurn(id),
  completeCallRecording: async (id: string, body: unknown) => {
    W.completes.push([id, body]);
    return { call_id: id, ...(body as object), received: 0 };
  },
}));

/** The realistic fake: signalling states, negotiationneeded, rollback. */
const pcs = FakePeerConnection.instances;

function fire(event: string, payload: unknown) {
  for (const fn of W.handlers[event] || []) fn(payload);
}

function emitted(event: string): unknown[] {
  return W.calls.filter((c) => c[0] === event).map((c) => c[1]);
}

async function fresh() {
  vi.resetModules();
  return import("./call-session");
}

/** Restore the api fakes to their defaults (tests that swapped one in). */
function resetApi() {
  const { ICE } = W;
  const row = W.row;
  W.api.dialCall = async () => row({ ice: ICE });
  W.api.acceptCall = async () => row({ status: "IN_CALL", connected_at: new Date().toISOString(), ice: ICE });
  W.api.declineCall = async () => row({ status: "DECLINED", end_reason: "declined" });
  W.api.hangupCall = async () => row({ status: "ENDED", end_reason: "hangup" });
  W.api.reportCallFailure = async () => row({ status: "FAILED", end_reason: "ice_failed" });
  W.api.getCall = async () => row({ status: "NO_ANSWER", end_reason: "no_answer" });
  W.api.getRingingCalls = async () => [] as unknown as Record<string, unknown>;
  W.api.getCallTurn = async () => ICE;
  for (const k of Object.keys(W.hits)) delete W.hits[k];
}

beforeEach(() => {
  for (const k of Object.keys(W.handlers)) delete W.handlers[k];
  W.calls.length = 0;
  W.completes.length = 0;
  pcs.length = 0;
  resetApi();
  vi.stubGlobal("RTCPeerConnection", FakePeerConnection);
  // jsdom's <audio> has no play(); a quiet stand-in that plays.
  vi.stubGlobal("Audio", class {
    autoplay = false;
    srcObject: unknown = null;
    setAttribute() {}
    async play() {}
    pause() {}
  });
  localStorage.setItem("praxis.user", JSON.stringify({ user_id: W.ME }));
  Object.defineProperty(window.navigator, "mediaDevices", {
    configurable: true,
    value: {
      getUserMedia: vi.fn(async () => ({
        getAudioTracks: () => [{ enabled: true, stop: vi.fn() }],
        getTracks: () => [{ enabled: true, stop: vi.fn() }],
      })),
    },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.removeItem("praxis.user");
});

async function ringIn(name = "Aïcha") {
  act(() =>
    fire("call:ringing", {
      call_id: "c1",
      from: { user_id: W.THEM, name },
      ring_timeout_s: 60,
    }),
  );
}

describe("call session", () => {
  it("a ring puts the session in incoming, with the caller's name and the 60 s window", async () => {
    const mod = await fresh();
    act(() => mod.wireCallSocket());
    const { result } = renderHook(() => mod.useCall());
    expect(result.current.phase).toBe("idle");

    await ringIn("Aïcha Diallo");
    expect(result.current.phase).toBe("incoming");
    expect(result.current.peerName).toBe("Aïcha Diallo");
    expect(result.current.ringSecondsLeft).toBe(60);
  });

  it("the offer that precedes the answer is buffered, then applied on answer", async () => {
    const mod = await fresh();
    act(() => mod.wireCallSocket());
    const { result } = renderHook(() => mod.useCall());

    await ringIn();
    // The caller sent the offer the moment the ring went out — we have no
    // engine yet, so it waits.
    act(() => fire("call:offer", { call_id: "c1", sdp: "CALLER_OFFER" }));
    expect(pcs).toHaveLength(0);

    await act(async () => {
      await mod.answer();
    });
    expect(pcs).toHaveLength(1);
    expect(pcs[0].remoteDescription?.sdp).toBe("CALLER_OFFER");
    // The answer went out over the socket, with the engine's SDP.
    expect(emitted("call:answer")).toEqual([{ callId: "c1", sdp: pcs[0].localDescription!.sdp }]);
    // …and with the offer in hand there is nothing to ask for (E3).
    expect(emitted("call:ready")).toEqual([]);

    // Media connects: the tab moves to in_call.
    act(() => pcs[0].setIceState("connected"));
    expect(result.current.phase).toBe("in_call");
  });

  it("decline asks the server and lands the session in ended", async () => {
    const mod = await fresh();
    act(() => mod.wireCallSocket());
    const { result } = renderHook(() => mod.useCall());

    await ringIn();
    await act(async () => {
      await mod.decline();
    });
    expect(result.current.phase).toBe("ended");
    expect(result.current.endedReason).toBe("declined");
  });

  it("a terminal event from ANY writer lands the session in the row's state", async () => {
    const mod = await fresh();
    act(() => mod.wireCallSocket());
    const { result } = renderHook(() => mod.useCall());

    await ringIn();
    // The sweep ended it while the tab was looking away.
    act(() =>
      fire("call:ended", {
        call_id: "c1",
        status: "NO_ANSWER",
        reason: "no_answer",
        duration_seconds: 0,
        ended_at: new Date().toISOString(),
      }),
    );
    expect(result.current.phase).toBe("ended");
    expect(result.current.endedReason).toBe("no_answer");
  });

  it("hang-up asks the server; a 409 (already ended) loses the race without throwing", async () => {
    const mod = await fresh();
    const { ApiError } = await import("@/lib/api-client");
    W.api.hangupCall = async () => {
      throw new ApiError("CALL_MOVED_ON", "This call has already ended", 409);
    };
    act(() => mod.wireCallSocket());
    const { result } = renderHook(() => mod.useCall());

    await ringIn();
    await act(async () => {
      await mod.hangup();
    });
    // The row closed first: the session must not claim a call that is gone.
    expect(result.current.phase).not.toBe("in_call");
  });

  it("dial mints the offer over the socket in the same breath as the ring", async () => {
    const mod = await fresh();
    act(() => mod.wireCallSocket());
    const { result } = renderHook(() => mod.useCall());

    await act(async () => {
      await mod.dial("g1", "Aïcha");
      await settle();
    });
    expect(result.current.phase).toBe("outgoing");
    expect(result.current.peerName).toBe("Aïcha");
    expect(emitted("call:offer")).toEqual([{ callId: "c1", sdp: pcs[0].offers[0], round: 1 }]);
  });

  it("a busy dial surfaces the translated error and returns to idle", async () => {
    const mod = await fresh();
    const { ApiError } = await import("@/lib/api-client");
    W.api.dialCall = async () => {
      throw new ApiError("CALLEE_BUSY", "That person is already on a call", 409);
    };
    act(() => mod.wireCallSocket());
    const { result } = renderHook(() => mod.useCall());

    await act(async () => {
      await mod.dial("g1", "Aïcha");
    });
    expect(result.current.phase).toBe("idle");
    expect(result.current.lastError).toBe("That person is on another call");
  });
});

/* ── PR-3: the ring channel, the push deep link, the honest path ─────────── */

describe("the ring channel and the push deep link (PR-3)", () => {
  it("a visible tab acks on the socket channel — the ack that stops the push", async () => {
    const mod = await fresh();
    act(() => mod.wireCallSocket());
    renderHook(() => mod.useCall());
    await ringIn();
    // Let the ack's microtask chain run (presentRing is async, jsdom's document
    // is visible, so it resolves to "socket" without touching notifications).
    await act(async () => {
      await Promise.resolve();
    });
    expect(emitted("call:ring_ack")).toEqual([{ callId: "c1", channel: "socket" }]);
  });

  it("an expired push link offers the redial path instead of a dead ring", async () => {
    const mod = await fresh();
    act(() => mod.wireCallSocket());
    const { result } = renderHook(() => mod.useCall());

    // The row says the call is over: the push arrived after the 60 s window.
    W.api.getCall = async () => W.row({ status: "NO_ANSWER", end_reason: "no_answer", callee_id: W.ME });
    await act(async () => {
      mod.initCallDeepLink("?ring=8f2f5a1e-3c22-4a53-9a2b-6e0f2c9d1a44&act=accept");
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(result.current.phase).toBe("idle");
    expect(result.current.redial).toEqual({ groupId: "g1", name: null });

    // One tap on "Call again" dials the same conversation.
    await act(async () => {
      await mod.redial();
    });
    expect(result.current.phase).toBe("outgoing");
    expect(result.current.redial).toBeNull();
  });

  it("a push that woke a cold app rebuilds the ring from the row, on the push channel", async () => {
    const mod = await fresh();
    act(() => mod.wireCallSocket());
    const { result } = renderHook(() => mod.useCall());

    W.api.getCall = async () =>
      W.row({ status: "RINGING", caller_id: W.THEM, callee_id: W.ME, caller_name: "Aïcha" });
    await act(async () => {
      mod.initCallDeepLink("?ring=8f2f5a1e-3c22-4a53-9a2b-6e0f2c9d1a44");
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(result.current.phase).toBe("incoming");
    expect(result.current.redial).toBeNull();
    expect(emitted("call:ring_ack")).toEqual([
      { callId: "8f2f5a1e-3c22-4a53-9a2b-6e0f2c9d1a44", channel: "push" },
    ]);
  });

  it("an old summary link (?call=) never rings and never offers a redial (A6)", async () => {
    const mod = await fresh();
    act(() => mod.wireCallSocket());
    const { result } = renderHook(() => mod.useCall());
    // Even a row that is still RINGING must not be turned into a ring by it.
    W.api.getCall = async () =>
      W.row({ status: "RINGING", caller_id: W.THEM, callee_id: W.ME, caller_name: "Aïcha" });
    await act(async () => {
      mod.initCallDeepLink("?call=8f2f5a1e-3c22-4a53-9a2b-6e0f2c9d1a44&act=accept");
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(result.current.phase).toBe("idle");
    expect(result.current.redial).toBeNull();
    expect(result.current.lastError).toBeNull();
    expect(emitted("call:ring_ack")).toEqual([]);
  });

  it("a link that is not a call id is ignored, not a ring out of nowhere", async () => {
    const mod = await fresh();
    act(() => mod.wireCallSocket());
    const { result } = renderHook(() => mod.useCall());
    await act(async () => {
      mod.initCallDeepLink("?ring=not-a-uuid&act=accept");
      await Promise.resolve();
    });
    expect(result.current.phase).toBe("idle");
    expect(result.current.redial).toBeNull();
  });
});

/* ── A6: the summary has its own page; the socket event only says so ─────── */

describe("call:summary_ready (A6)", () => {
  it("records a notice for the toast and opens nothing", async () => {
    const mod = await fresh();
    act(() => mod.wireCallSocket());
    const { result } = renderHook(() => mod.useCall());
    act(() => fire("call:summary_ready", { call_id: "c9", status: "PENDING_REVIEW" }));
    expect(result.current.summaryNotice).toEqual({ call_id: "c9", status: "PENDING_REVIEW" });
    expect("draftCallId" in result.current).toBe(false);
    act(() => mod.clearSummaryNotice());
    expect(result.current.summaryNotice).toBeNull();
  });
});

describe("call:summary_ready refreshes the pinned draft (O3)", () => {
  it("every event bumps the tick; a redraft is not a new notice", async () => {
    const mod = await fresh();
    act(() => mod.wireCallSocket());
    const { result } = renderHook(() => mod.useCall());
    act(() => fire("call:summary_ready", { call_id: "c9", status: "PENDING_REVIEW", redraft: true }));
    expect(result.current.summaryTick).toBe(1);
    expect(result.current.summaryNotice).toBeNull();
    act(() => fire("call:summary_ready", { call_id: "c9", status: "PENDING_REVIEW" }));
    expect(result.current.summaryTick).toBe(2);
    expect(result.current.summaryNotice).toEqual({ call_id: "c9", status: "PENDING_REVIEW" });
  });
});

/* ── The side declaration (audit A2) ─────────────────────────────────────── */

describe("the recorded side is declared when the call ends (A2)", () => {
  async function connectedCall(mod: Awaited<ReturnType<typeof fresh>>) {
    await ringIn();
    W.api.acceptCall = async () =>
      W.row({ status: "IN_CALL", connected_at: new Date().toISOString(), ice: W.ICE, recording_enabled: true });
    await act(async () => {
      await mod.answer();
    });
    act(() => {
      pcs[0].iceConnectionState = "connected";
      pcs[0].oniceconnectionstatechange?.({} as Event);
    });
  }

  it("a browser that cannot record still declares its side, with zero parts, so the server need not wait", async () => {
    // jsdom has no MediaRecorder: the recorder cannot start.
    const mod = await fresh();
    act(() => mod.wireCallSocket());
    await connectedCall(mod);
    await act(async () => {
      await mod.hangup();
    });
    await act(async () => {
      await mod.callUploads().idle();
    });
    expect(W.completes).toEqual([["c1", { side: "callee", parts: 0 }]]);
  });

  it("a call that never connected declares nothing", async () => {
    const mod = await fresh();
    act(() => mod.wireCallSocket());
    await ringIn();
    await act(async () => {
      await mod.decline();
    });
    await act(async () => {
      await mod.callUploads().idle();
    });
    expect(W.completes).toEqual([]);
  });
});

/* ── Owner decision A-1: no browser speech capture during calls ──────────── */

describe("the browser live capture is gone (A-1)", () => {
  it("a recorded call that connects never starts the browser speech recogniser", async () => {
    const constructed = vi.fn();
    class FakeRecognition {
      continuous = false;
      interimResults = false;
      lang = "";
      onresult: unknown = null;
      onerror: unknown = null;
      onend: unknown = null;
      constructor() {
        constructed();
      }
      start() {}
      stop() {}
      abort() {}
    }
    vi.stubGlobal("SpeechRecognition", FakeRecognition);
    vi.stubGlobal("webkitSpeechRecognition", FakeRecognition);

    const mod = await fresh();
    act(() => mod.wireCallSocket());
    const { result } = renderHook(() => mod.useCall());
    await ringIn();
    W.api.acceptCall = async () =>
      W.row({ status: "IN_CALL", connected_at: new Date().toISOString(), ice: W.ICE, recording_enabled: true });
    await act(async () => {
      await mod.answer();
    });
    act(() => {
      pcs[0].iceConnectionState = "connected";
      pcs[0].oniceconnectionstatechange?.({} as Event);
    });
    expect(result.current.phase).toBe("in_call");
    expect(constructed).not.toHaveBeenCalled();

    await act(async () => {
      await mod.hangup();
    });
  });
});

/* ── PR-3: the overlay's noise switch (§4.4) ─────────────────────────────── */

describe("the noise switch (PR-3)", () => {
  it("off is instant; on is the engine's answer, and is never claimed early", async () => {
    const mod = await fresh();
    act(() => mod.wireCallSocket());
    const { result } = renderHook(() => mod.useCall());

    // Taken before any call, the switch still means something: it is the
    // preference the NEXT call resolves, so it lands on the state at once.
    await act(async () => {
      await mod.setNoise(false);
    });
    expect(result.current.noise).toEqual({ enabled: false, status: "off", reason: null });

    await act(async () => {
      await mod.dial("g1", "Aïcha");
    });
    expect(result.current.phase).toBe("outgoing");

    // Mid-call, ON: this jsdom has no WebAudio, so the engine cannot build the
    // worklet graph. The session has to report THAT — unavailable, with the
    // reason — rather than a hopeful "on" the overlay would render as a lie.
    await act(async () => {
      await mod.setNoise(true);
    });
    expect(result.current.noise).toEqual({
      enabled: true,
      status: "unavailable",
      reason: "no_audio_context",
    });
  });
});

/* ── FN-1: the page going away ends the server row at once ───────────────── */

describe("the page goes away mid-call (FN-1)", () => {
  // Every `fresh()` in this file registers its own pagehide listener on
  // window, and listeners outlive their test. A call id unique to each test
  // lets the assertion tell THIS tab's report from the leftovers' — and the
  // first test must end its call, or its listener stays armed for the whole
  // rest of the file.

  function pageHideAndCollect(callId: string) {
    const fakeFetch = vi.fn(
      async (_url: string | URL, _init?: RequestInit) => ({ status: 200 }),
    );
    const prevFetch = globalThis.fetch;
    vi.stubGlobal("fetch", fakeFetch);
    try {
      act(() => {
        window.dispatchEvent(new Event("pagehide"));
      });
    } finally {
      // Restore exactly the previous state (possibly "no fetch") — unstubbing
      // all globals here would drop beforeEach's RTCPeerConnection stub.
      vi.stubGlobal("fetch", prevFetch);
    }
    return fakeFetch.mock.calls.filter(([url]) =>
      String(url).includes(`/${callId}/hangup`),
    );
  }

  it("an active call sends the keep-alive hang-up on pagehide", async () => {
    const mod = await fresh();
    const PH_ID = "c-pagehide-active";
    W.api.dialCall = async () => W.row({ call_id: PH_ID, ice: W.ICE });
    act(() => mod.wireCallSocket());
    const { result } = renderHook(() => mod.useCall());

    await act(async () => {
      await mod.dial("g1", "Aïcha");
    });
    expect(result.current.phase).toBe("outgoing");

    const hangups = pageHideAndCollect(PH_ID);
    expect(hangups.length).toBeGreaterThanOrEqual(1);
    // A10: this was /api/tenant/comms/calls/…, a route that does not exist, so
    // every closed tab left a 30-minute phantom call.
    expect(String(hangups[0][0])).toBe(`/api/tenant/smartcomm/calls/${PH_ID}/hangup`);
    const init = hangups[0][1] as RequestInit;
    expect(init.method).toBe("POST");
    // keepalive is the whole point: it is the only network call a dying page
    // is owed, and without it the row is left to the 30-minute cap.
    expect(init.keepalive).toBe(true);
    // B9: the server decides how a call ended; the client sends no reason.
    expect(init.body).toBe("{}");
    const headers = new Headers(init.headers);
    expect(headers.get("Content-Type")).toBe("application/json");
    // The env header rides from the token store, whatever the session set it
    // to — a keep-alive that dials the wrong schema would be a silent miss.
    expect(headers.get("X-Praxis-Env")).toMatch(/^(live|sandbox)$/);

    // Disarm this instance's listener for the rest of the file.
    await act(async () => {
      await mod.hangup();
    });
    expect(result.current.phase).toBe("ended");
  });

  it("an idle tab sends nothing when the page goes", async () => {
    await fresh();
    const hangups = pageHideAndCollect("c-pagehide-idle");
    expect(hangups).toEqual([]);
  });

  it("a tab that is only ringing sends nothing: that would decline the call on every device (A12)", async () => {
    const mod = await fresh();
    const PH_ID = "c-pagehide-ringing";
    act(() => mod.wireCallSocket());
    act(() => fire("call:ringing", { call_id: PH_ID, from: { user_id: W.THEM, name: "A" }, ring_timeout_s: 60 }));
    const hangups = pageHideAndCollect(PH_ID);
    expect(hangups).toEqual([]);
    await act(async () => {
      await mod.decline();
    });
  });
});

/* ── PR-4: failures, races and rings on every device ────────────────────── */

const CALL_ID = "8f2f5a1e-3c22-4a53-9a2b-6e0f2c9d1a44";

function ringingRow(over: Record<string, unknown> = {}) {
  return {
    ...W.row({ call_id: CALL_ID, caller_id: W.THEM, callee_id: W.ME, status: "RINGING" }),
    caller_name: "Aïcha",
    ring_seconds_left: 50,
    recording_enabled: false,
    noise_suppression: false,
    ...over,
  };
}

/** A service worker that pages can hear from (jsdom has none). */
function fakeServiceWorker() {
  const target = new EventTarget();
  Object.defineProperty(window.navigator, "serviceWorker", { configurable: true, value: target });
  return {
    post: (data: unknown) => target.dispatchEvent(Object.assign(new Event("message"), { data })),
    remove: () => Object.defineProperty(window.navigator, "serviceWorker", { configurable: true, value: undefined }),
  };
}

describe("dial and answer open the mic first, and a double tap is one call (E6, E7)", () => {
  it("a double tap dials once: the phase is `dialing` before the first await", async () => {
    const mod = await fresh();
    act(() => mod.wireCallSocket());
    const { result } = renderHook(() => mod.useCall());
    await act(async () => {
      // Both taps land before the first await of the first one resolves.
      await Promise.all([mod.dial("g1", "Aïcha"), mod.dial("g1", "Aïcha")]);
    });
    expect(W.hits.dialCall).toBe(1);
    expect(result.current.phase).toBe("outgoing");
  });

  it("a refused microphone rings nobody: no dial reaches the server", async () => {
    const mod = await fresh();
    (navigator.mediaDevices.getUserMedia as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      Object.assign(new Error("denied"), { name: "NotAllowedError" }),
    );
    act(() => mod.wireCallSocket());
    const { result } = renderHook(() => mod.useCall());
    await act(async () => {
      await mod.dial("g1", "Aïcha");
    });
    expect(W.hits.dialCall).toBeUndefined();
    expect(result.current.phase).toBe("idle");
    expect(result.current.lastError).toMatch(/Microphone blocked/);
  });

  it("an engine that fails after the dial hangs the call up, so the callee stops ringing", async () => {
    const mod = await fresh();
    vi.stubGlobal("RTCPeerConnection", class {
      constructor() {
        throw new Error("no WebRTC here");
      }
    });
    act(() => mod.wireCallSocket());
    const { result } = renderHook(() => mod.useCall());
    await act(async () => {
      await mod.dial("g1", "Aïcha");
    });
    expect(W.hits.dialCall).toBe(1);
    expect(W.hits.hangupCall).toBe(1);
    expect(result.current.phase).toBe("idle");
  });

  it("hanging up while the dial is in flight cancels the call the server creates", async () => {
    const mod = await fresh();
    let release: () => void = () => {};
    W.api.dialCall = () => new Promise((r) => {
      release = () => r(W.row({ ice: W.ICE }));
    });
    act(() => mod.wireCallSocket());
    const { result } = renderHook(() => mod.useCall());
    let dialing: Promise<void> = Promise.resolve();
    await act(async () => {
      dialing = mod.dial("g1", "Aïcha");
      await settle();
    });
    await act(async () => {
      await mod.hangup();
      release();
      await dialing;
    });
    expect(W.hits.hangupCall).toBe(1);
    expect(result.current.phase).toBe("idle");
    expect(pcs).toHaveLength(0);
  });

  it("a refused microphone on answer leaves the call ringing, here and on the person's other devices", async () => {
    const mod = await fresh();
    (navigator.mediaDevices.getUserMedia as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      Object.assign(new Error("denied"), { name: "NotAllowedError" }),
    );
    act(() => mod.wireCallSocket());
    const { result } = renderHook(() => mod.useCall());
    await ringIn();
    await act(async () => {
      await mod.answer();
    });
    expect(W.hits.acceptCall).toBeUndefined();
    expect(W.hits.declineCall).toBeUndefined();
    expect(result.current.phase).toBe("incoming");
    expect(result.current.answerError).toMatch(/Microphone blocked/);
  });

  it("an engine that fails after the accept reports the failure, so nobody is left IN_CALL", async () => {
    const mod = await fresh();
    act(() => mod.wireCallSocket());
    const { result } = renderHook(() => mod.useCall());
    await ringIn();
    vi.stubGlobal("RTCPeerConnection", class {
      constructor() {
        throw new Error("no WebRTC here");
      }
    });
    await act(async () => {
      await mod.answer();
    });
    expect(W.hits.acceptCall).toBe(1);
    expect(W.hits.reportCallFailure).toBe(1);
    expect(result.current.phase).toBe("ended");
  });

  it("tells the server WHY the start failed, not a guessed ice_failed (08/12/2026)", async () => {
    const mod = await fresh();
    act(() => mod.wireCallSocket());
    renderHook(() => mod.useCall());
    await ringIn();
    vi.stubGlobal("RTCPeerConnection", class {
      constructor() {
        throw new Error("no WebRTC here");
      }
    });
    await act(async () => {
      await mod.answer();
    });
    expect(W.failure).toEqual({ reason: "Error: no WebRTC here", stage: "start" });
  });
});

describe("negotiation across the socket (E1–E3)", () => {
  it("call:accepted no longer re-sends the offer; call:ready does, only while unanswered", async () => {
    const mod = await fresh();
    act(() => mod.wireCallSocket());
    await act(async () => {
      await mod.dial("g1", "Aïcha");
      await settle();
    });
    expect(emitted("call:offer")).toHaveLength(1);

    act(() => fire("call:accepted", { call_id: "c1" }));
    expect(emitted("call:offer")).toHaveLength(1);

    await act(async () => {
      fire("call:ready", { call_id: "c1" });
      await settle();
    });
    expect(emitted("call:offer")).toHaveLength(2);
    expect(emitted("call:offer")[1]).toEqual(emitted("call:offer")[0]);

    // Answered: ready again changes nothing.
    await act(async () => {
      fire("call:answer", { call_id: "c1", sdp: "answer-remote-1" });
      await settle();
    });
    act(() => fire("call:ready", { call_id: "c1" }));
    expect(emitted("call:offer")).toHaveLength(2);
  });

  it("the caller's candidates that arrive while ringing are applied after the answer (E2)", async () => {
    const mod = await fresh();
    act(() => mod.wireCallSocket());
    await ringIn();
    act(() => {
      fire("call:ice", { call_id: "c1", candidate: { candidate: "early-1" } });
      fire("call:offer", { call_id: "c1", sdp: "CALLER_OFFER" });
      fire("call:ice", { call_id: "c1", candidate: { candidate: "early-2" } });
    });
    await act(async () => {
      await mod.answer();
      await settle();
    });
    expect(pcs[0].candidates).toEqual([{ candidate: "early-1" }, { candidate: "early-2" }]);
  });

  it("the other side's voice that autoplay refuses surfaces as audioBlocked (E4)", async () => {
    const mod = await fresh();
    act(() => mod.wireCallSocket());
    const { result } = renderHook(() => mod.useCall());
    const refused = vi.fn(async () => {
      throw new DOMException("not allowed", "NotAllowedError");
    });
    vi.stubGlobal("Audio", class {
      autoplay = false;
      srcObject: unknown = null;
      setAttribute() {}
      play = refused;
      pause() {}
    });
    await act(async () => {
      await mod.dial("g1", "Aïcha");
      await settle();
    });
    await act(async () => {
      pcs[0].ontrack?.({ streams: [{} as MediaStream] });
      await settle();
    });
    expect(result.current.audioBlocked).toBe(true);
  });
});

describe("rings on every device, and they stop everywhere (A12, A13, E8)", () => {
  it("another device's ring ack does not silence this one (A12)", async () => {
    const mod = await fresh();
    act(() => mod.wireCallSocket());
    const { result } = renderHook(() => mod.useCall());
    await ringIn();
    act(() => fire("call:ring_ack", { call_id: "c1", channel: "socket" }));
    expect(result.current.phase).toBe("incoming");
  });

  it("answered on another device: this one stops ringing and says so, not 'missed' (E8)", async () => {
    const mod = await fresh();
    act(() => mod.wireCallSocket());
    const { result } = renderHook(() => mod.useCall());
    await ringIn();
    act(() => fire("call:accepted", { call_id: "c1", by: { user_id: W.ME } }));
    expect(result.current.phase).toBe("ended");
    expect(result.current.endedReason).toBe("answered_elsewhere");
  });

  it("the device that answered is not told it answered elsewhere", async () => {
    const mod = await fresh();
    act(() => mod.wireCallSocket());
    const { result } = renderHook(() => mod.useCall());
    await ringIn();
    await act(async () => {
      const answering = mod.answer();
      fire("call:accepted", { call_id: "c1", by: { user_id: W.ME } });
      await answering;
    });
    expect(result.current.phase).toBe("connecting");
  });

  it("the caller's other tabs learn a call is ringing from another device, until it ends", async () => {
    const mod = await fresh();
    act(() => mod.wireCallSocket());
    const { result } = renderHook(() => mod.useCall());
    act(() => fire("call:ringing_sent", { call_id: "c9", to: { user_id: W.THEM, name: "Aïcha" } }));
    expect(result.current.elsewhere).toEqual({ callId: "c9", peerName: "Aïcha", status: "ringing" });
    act(() => fire("call:accepted", { call_id: "c9" }));
    expect(result.current.elsewhere?.status).toBe("in_call");
    act(() => fire("call:ended", { call_id: "c9", status: "ENDED", reason: "hangup" }));
    expect(result.current.elsewhere).toBeNull();
    expect(result.current.phase).toBe("idle");
  });

  it("an app opened mid-ring shows the ring the socket never delivered (A13)", async () => {
    const mod = await fresh();
    W.api.getRingingCalls = async () => [ringingRow()] as unknown as Record<string, unknown>;
    act(() => mod.wireCallSocket());
    const { result } = renderHook(() => mod.useCall());
    await act(async () => {
      fire("connect", undefined);
      await settle();
    });
    expect(result.current.phase).toBe("incoming");
    expect(result.current.peerName).toBe("Aïcha");
    expect(result.current.ringSecondsLeft).toBe(50);
    expect(result.current.callsAvailable).toBe(true);
    expect(emitted("call:ring_ack")).toEqual([{ callId: CALL_ID, channel: "socket" }]);
  });

  it("a ring the server no longer lists ends on the next read (A13)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const mod = await fresh();
      W.api.getRingingCalls = async () => [ringingRow()] as unknown as Record<string, unknown>;
      act(() => mod.wireCallSocket());
      const { result } = renderHook(() => mod.useCall());
      await act(async () => {
        fire("connect", undefined);
        await settle();
      });
      expect(result.current.phase).toBe("incoming");
      W.api.getRingingCalls = async () => [] as unknown as Record<string, unknown>;
      W.api.getCall = async () => W.row({ call_id: CALL_ID, status: "CANCELLED", end_reason: "cancelled" });
      vi.advanceTimersByTime(5_000);
      await act(async () => {
        await mod.reconcileRinging(true);
        await settle();
      });
      expect(result.current.phase).toBe("ended");
      expect(result.current.endedReason).toBe("cancelled");
    } finally {
      vi.useRealTimers();
    }
  });

  it("a ring whose row still says RINGING after its window ends here anyway (A13: never sticks)", async () => {
    vi.useFakeTimers();
    try {
      const mod = await fresh();
      W.api.getCall = async () => W.row({ status: "RINGING" });
      act(() => mod.wireCallSocket());
      const { result } = renderHook(() => mod.useCall());
      act(() => fire("call:ringing", { call_id: "c1", from: { user_id: W.THEM, name: "A" }, ring_timeout_s: 2 }));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2_000);
      });
      expect(result.current.phase).toBe("incoming");
      await act(async () => {
        await vi.advanceTimersByTimeAsync(mod.RING_EXPIRY_GRACE_MS);
      });
      expect(result.current.phase).toBe("ended");
      expect(result.current.endedReason).toBe("no_answer");
    } finally {
      vi.useRealTimers();
    }
  });

  it("calls that are off for this person are known, so nothing offers to ring", async () => {
    const mod = await fresh();
    const { ApiError } = await import("@/lib/api-client");
    W.api.getRingingCalls = async () => {
      throw new ApiError("FEATURE_DISABLED", "Calls are off", 403);
    };
    act(() => mod.wireCallSocket());
    const { result } = renderHook(() => mod.useCall());
    await act(async () => {
      fire("connect", undefined);
      await settle();
    });
    expect(result.current.callsAvailable).toBe(false);
  });
});

describe("the service worker's hand-offs (A8, A14, step 6–7)", () => {
  it("Answer on the notification, with this window open, answers without a reload", async () => {
    const sw = fakeServiceWorker();
    try {
      const mod = await fresh();
      act(() => mod.wireCallSocket());
      const { result } = renderHook(() => mod.useCall());
      W.api.getCall = async () => ringingRow();
      act(() => fire("call:ringing", { call_id: CALL_ID, from: { user_id: W.THEM, name: "Aïcha" }, ring_timeout_s: 60 }));
      await act(async () => {
        sw.post({ type: "praxis:call-action", call_id: CALL_ID, act: "accept" });
        await settle();
      });
      expect(W.hits.acceptCall).toBe(1);
      expect(result.current.phase).toBe("connecting");
    } finally {
      sw.remove();
    }
  });

  it("a cancel push ends the ring in this window with the outcome it names", async () => {
    const sw = fakeServiceWorker();
    try {
      const mod = await fresh();
      act(() => mod.wireCallSocket());
      const { result } = renderHook(() => mod.useCall());
      act(() => fire("call:ringing", { call_id: CALL_ID, from: { user_id: W.THEM, name: "Aïcha" }, ring_timeout_s: 60 }));
      act(() => sw.post({ type: "praxis:call-cancel", data: { call_id: CALL_ID, outcome: "answered" } }));
      expect(result.current.phase).toBe("ended");
      expect(result.current.endedReason).toBe("answered_elsewhere");
    } finally {
      sw.remove();
    }
  });

  it("a ring push handed to a visible page rings in-app from the server's list", async () => {
    const sw = fakeServiceWorker();
    try {
      const mod = await fresh();
      W.api.getRingingCalls = async () => [ringingRow()] as unknown as Record<string, unknown>;
      act(() => mod.wireCallSocket());
      const { result } = renderHook(() => mod.useCall());
      await act(async () => {
        sw.post({ type: "praxis:call-ring", data: { call_id: CALL_ID } });
        await settle();
      });
      expect(result.current.phase).toBe("incoming");
    } finally {
      sw.remove();
    }
  });

  it("Decline from a cold app declines without showing a ring screen", async () => {
    const mod = await fresh();
    W.api.getCall = async () => ringingRow();
    W.api.declineCall = async () => W.row({ call_id: CALL_ID, status: "DECLINED", end_reason: "declined" });
    act(() => mod.wireCallSocket());
    const { result } = renderHook(() => mod.useCall());
    await act(async () => {
      mod.initCallDeepLink(`?ring=${CALL_ID}&act=decline`);
      await settle();
    });
    expect(W.hits.declineCall).toBe(1);
    // No ring was presented on the way: a presented ring acks its channel.
    expect(emitted("call:ring_ack")).toEqual([]);
    expect(result.current.phase).toBe("ended");
    expect(result.current.endedReason).toBe("declined");
  });

  it("the intent survives a login redirect: kept at boot, acted on after sign-in", async () => {
    const { captureCallIntent } = await import("./call-intent");
    captureCallIntent(`?ring=${CALL_ID}&act=accept`);
    const mod = await fresh();
    W.api.getCall = async () => ringingRow();
    act(() => mod.wireCallSocket());
    const { result } = renderHook(() => mod.useCall());
    await act(async () => {
      // After login the URL is plain /comms: the kept intent is what remains.
      mod.initCallDeepLink("");
      await settle();
    });
    expect(W.hits.acceptCall).toBe(1);
    expect(result.current.phase).toBe("connecting");
  });
});

describe("the ringing read on a fresh load (A13)", () => {
  it("runs when the session is wired, even if the socket connected first", async () => {
    const mod = await fresh();
    W.api.getRingingCalls = async () => [ringingRow()] as unknown as Record<string, unknown>;
    const { result } = renderHook(() => mod.useCall());
    await act(async () => {
      mod.wireCallSocket(); // no `connect` event: it already happened
      await settle();
    });
    expect(result.current.phase).toBe("incoming");
  });
});

describe("answer without recording (PR-6, audit G5)", () => {
  it("the callee's choice reaches the server, and this side neither records nor shows the banner", async () => {
    const mod = await fresh();
    act(() => mod.wireCallSocket());
    await ringIn();
    W.api.acceptCall = async () =>
      W.row({ status: "IN_CALL", connected_at: new Date().toISOString(), ice: W.ICE, recording_enabled: false });
    await act(async () => {
      await mod.answer({ record: false });
    });
    expect(W.acceptOpts).toEqual({ record: false });
    const { result } = renderHook(() => mod.useCall());
    expect(result.current.recordingEnabled).toBe(false);
  });

  it("a plain answer asks for nothing special", async () => {
    const mod = await fresh();
    act(() => mod.wireCallSocket());
    await ringIn();
    await act(async () => {
      await mod.answer();
    });
    expect(W.acceptOpts).toEqual({ record: undefined });
  });

  it("the caller learns from call:accepted that the callee declined the recording", async () => {
    const mod = await fresh();
    act(() => mod.wireCallSocket());
    W.api.dialCall = async () => W.row({ ice: W.ICE, recording_enabled: true, caller_id: W.ME, callee_id: W.THEM });
    await act(async () => {
      await mod.dial("g1", "Bruno");
    });
    const { result } = renderHook(() => mod.useCall());
    expect(result.current.recordingEnabled).toBe(true);
    act(() => fire("call:accepted", { call_id: "c1", recording_enabled: false }));
    expect(result.current.recordingEnabled).toBe(false);
    expect(result.current.call?.recording_enabled).toBe(false);
  });
});

/* ── The other side's microphone (call:mute) ─────────────────────────────── */

/** A microphone whose one track is the SAME object every time it is asked
 *  for, so a mute set on it can be read back (the default fake's is not). */
function stableMic(deviceId: string) {
  const track = { enabled: true, stop: vi.fn(), getSettings: () => ({ deviceId }) };
  const stream = { getAudioTracks: () => [track], getTracks: () => [track] };
  return { track, stream };
}

type Listed = { kind: string; deviceId: string; label: string };

/**
 * The browser's media devices for one test: which microphone each
 * getUserMedia opens, what enumerateDevices lists, and the devicechange
 * listeners the session registered. Install BEFORE wireCallSocket().
 */
function stubMedia(list: Listed[], mics: Record<string, ReturnType<typeof stableMic>> = {}) {
  const world = { list, changed: [] as Array<() => void>, refuse: null as null | string };
  const first = stableMic("default");
  const getUserMedia = vi.fn(async (c: { audio?: { deviceId?: { exact?: string } } }) => {
    const id = c?.audio?.deviceId?.exact;
    if (!id) return first.stream;
    if (world.refuse === id) throw new DOMException("in use", "NotReadableError");
    return (mics[id] ||= stableMic(id)).stream;
  });
  Object.defineProperty(window.navigator, "mediaDevices", {
    configurable: true,
    value: {
      getUserMedia,
      enumerateDevices: vi.fn(async () => world.list),
      addEventListener: (ev: string, fn: () => void) => {
        if (ev === "devicechange") world.changed.push(fn);
      },
    },
  });
  return { world, first, mics, getUserMedia };
}

/** Answer the ring and bring the media up: this tab is the callee, in_call. */
async function connectAsCallee(mod: Awaited<ReturnType<typeof fresh>>) {
  act(() => mod.wireCallSocket());
  const hook = renderHook(() => mod.useCall());
  await ringIn();
  await act(async () => {
    await mod.answer();
  });
  await act(async () => {
    pcs[0].setIceState("connected");
    await settle(3);
  });
  return hook;
}

describe("the other side's microphone (call:mute)", () => {
  it("says where this microphone stands the moment media connects", async () => {
    stubMedia([]);
    const mod = await fresh();
    const { result } = await connectAsCallee(mod);
    expect(result.current.phase).toBe("in_call");
    expect(emitted("call:mute")).toEqual([{ callId: "c1", muted: false }]);
    await act(async () => {
      await mod.hangup();
    });
  });

  it("tells the other side on every mute and unmute", async () => {
    const { first } = stubMedia([]);
    const mod = await fresh();
    const { result } = await connectAsCallee(mod);
    W.calls.length = 0;

    act(() => mod.setMuted(true));
    expect(first.track.enabled).toBe(false);
    expect(result.current.muted).toBe(true);
    act(() => mod.setMuted(false));
    expect(result.current.muted).toBe(false);

    expect(emitted("call:mute")).toEqual([
      { callId: "c1", muted: true },
      { callId: "c1", muted: false },
    ]);
    await act(async () => {
      await mod.hangup();
    });
  });

  it("shows the other side as muted when they say so, and live again when they unmute", async () => {
    stubMedia([]);
    const mod = await fresh();
    const { result } = await connectAsCallee(mod);
    expect(result.current.peerMuted).toBe(false);

    act(() => fire("call:mute", { call_id: "c1", muted: true }));
    expect(result.current.peerMuted).toBe(true);
    act(() => fire("call:mute", { call_id: "c1", muted: false }));
    expect(result.current.peerMuted).toBe(false);
    await act(async () => {
      await mod.hangup();
    });
  });

  it("ignores another call's event, a state that is not a boolean, and anything before this tab is in the call", async () => {
    stubMedia([]);
    const mod = await fresh();
    act(() => mod.wireCallSocket());
    const { result } = renderHook(() => mod.useCall());
    await ringIn();
    // Still ringing here: no engine, so nothing to be muted on.
    act(() => fire("call:mute", { call_id: "c1", muted: true }));
    expect(result.current.peerMuted).toBe(false);

    await act(async () => {
      await mod.answer();
    });
    act(() => {
      fire("call:mute", { call_id: "another-call", muted: true });
      fire("call:mute", { call_id: "c1", muted: "true" });
      fire("call:mute", { call_id: "c1" });
      fire("call:mute", null);
    });
    expect(result.current.peerMuted).toBe(false);
    await act(async () => {
      await mod.hangup();
    });
  });

  it("the indicator goes when the call ends, whoever ended it, and a late event cannot bring it back", async () => {
    stubMedia([]);
    const mod = await fresh();
    const { result } = await connectAsCallee(mod);
    act(() => fire("call:mute", { call_id: "c1", muted: true }));
    expect(result.current.peerMuted).toBe(true);

    act(() => fire("call:ended", { call_id: "c1", status: "ENDED", reason: "hangup" }));
    expect(result.current.phase).toBe("ended");
    expect(result.current.peerMuted).toBe(false);

    act(() => fire("call:mute", { call_id: "c1", muted: true }));
    expect(result.current.peerMuted).toBe(false);
  });

  it("hanging up here clears it too, and the next call starts clean", async () => {
    stubMedia([]);
    const mod = await fresh();
    const { result } = await connectAsCallee(mod);
    act(() => fire("call:mute", { call_id: "c1", muted: true }));
    await act(async () => {
      await mod.hangup();
    });
    expect(result.current.peerMuted).toBe(false);
    await act(async () => {
      await mod.dial("g1", "Aïcha");
    });
    expect(result.current.peerMuted).toBe(false);
    expect(result.current.muted).toBe(false);
    await act(async () => {
      await mod.hangup();
    });
  });

  it("after the socket reconnects mid-call it repeats its state and asks for theirs", async () => {
    stubMedia([]);
    const mod = await fresh();
    await connectAsCallee(mod);
    act(() => mod.setMuted(true));
    W.calls.length = 0;

    act(() => fire("connect", undefined));
    expect(emitted("call:mute")).toEqual([{ callId: "c1", muted: true, sync: true }]);
    await act(async () => {
      await mod.hangup();
    });
  });

  it("a reconnect outside a call says nothing", async () => {
    stubMedia([]);
    const mod = await fresh();
    act(() => mod.wireCallSocket());
    await ringIn();
    W.calls.length = 0;
    act(() => fire("connect", undefined));
    expect(emitted("call:mute")).toEqual([]);
  });

  it("answers a side that asks, with its own state and without asking back", async () => {
    stubMedia([]);
    const mod = await fresh();
    const { result } = await connectAsCallee(mod);
    act(() => mod.setMuted(true));
    W.calls.length = 0;

    act(() => fire("call:mute", { call_id: "c1", muted: false, sync: true }));
    expect(result.current.peerMuted).toBe(false);
    expect(emitted("call:mute")).toEqual([{ callId: "c1", muted: true }]);

    // A plain event is never answered: two tabs cannot ping each other for ever.
    W.calls.length = 0;
    act(() => fire("call:mute", { call_id: "c1", muted: true }));
    expect(emitted("call:mute")).toEqual([]);
    await act(async () => {
      await mod.hangup();
    });
  });

  it("after the media path recovers (an ICE restart) it repeats its state and asks for theirs", async () => {
    stubMedia([]);
    const mod = await fresh();
    const { result } = await connectAsCallee(mod);
    W.calls.length = 0;

    pcs[0].setSound(false);
    await vi.waitFor(() => expect(result.current.recovering).toBe(true), { timeout: 5_000 });
    expect(emitted("call:mute")).toEqual([]);
    pcs[0].setSound(true);
    await vi.waitFor(() => expect(result.current.recovering).toBe(false), { timeout: 2_000 });
    expect(result.current.recovering).toBe(false);
    expect(emitted("call:mute")).toEqual([{ callId: "c1", muted: false, sync: true }]);
    await act(async () => {
      await mod.hangup();
    });
  });
});

/* ── Where the sound plays (audio-route.ts) ──────────────────────────────── */

const ANDROID: Listed[] = [
  { kind: "audioinput", deviceId: "default", label: "Default" },
  { kind: "audioinput", deviceId: "spk", label: "Speakerphone" },
  { kind: "audioinput", deviceId: "ear", label: "Headset earpiece" },
];
const IPHONE: Listed[] = [{ kind: "audioinput", deviceId: "abc", label: "iPhone Microphone" }];
const DESKTOP: Listed[] = [
  { kind: "audioinput", deviceId: "mic1", label: "Microphone (Realtek)" },
  { kind: "audiooutput", deviceId: "default", label: "Default - Speakers (Realtek)" },
  { kind: "audiooutput", deviceId: "out1", label: "Speakers (Realtek)" },
  { kind: "audiooutput", deviceId: "out2", label: "Headset (Jabra)" },
];

describe("the phone's Speaker / Earpiece switch (Android Chrome)", () => {
  it("is offered once media is up, on the route Chrome starts a call on", async () => {
    stubMedia(ANDROID);
    const mod = await fresh();
    const { result } = await connectAsCallee(mod);
    expect(result.current.audio).toEqual({
      kind: "route",
      routes: [{ route: "speaker", deviceId: "spk" }, { route: "earpiece", deviceId: "ear" }],
      current: "speaker",
      busy: false,
      failed: false,
    });
    await act(async () => {
      await mod.hangup();
    });
  });

  it("is not offered on an iPhone, or where the browser lists no devices", async () => {
    stubMedia(IPHONE);
    const mod = await fresh();
    const { result } = await connectAsCallee(mod);
    expect(result.current.audio.kind).toBe("none");
    await act(async () => {
      await mod.hangup();
    });
  });

  it("Earpiece moves the call onto the earpiece's microphone, in place, and stays muted if it was", async () => {
    const { first, mics, getUserMedia } = stubMedia(ANDROID);
    const mod = await fresh();
    const { result } = await connectAsCallee(mod);
    act(() => mod.setMuted(true));
    const offers = emitted("call:offer").length;

    await act(async () => {
      await mod.setAudioRoute("earpiece");
    });

    expect(getUserMedia).toHaveBeenLastCalledWith({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, deviceId: { exact: "ear" } },
      video: false,
    });
    expect(pcs[0].senders[0].track).toBe(mics.ear.track);
    expect(mics.ear.track.enabled).toBe(false);
    expect(first.track.stop).toHaveBeenCalled();
    expect(result.current.audio).toMatchObject({ kind: "route", current: "earpiece", busy: false, failed: false });
    expect(result.current.muted).toBe(true);
    expect(result.current.phase).toBe("in_call");
    // No renegotiation, and the call was never reported as failed or ended.
    expect(emitted("call:offer")).toHaveLength(offers);
    expect(W.hits.reportCallFailure).toBeUndefined();
    expect(W.hits.hangupCall).toBeUndefined();

    // Unmuting reaches the NEW microphone.
    act(() => mod.setMuted(false));
    expect(mics.ear.track.enabled).toBe(true);

    // And back to the loudspeaker.
    await act(async () => {
      await mod.setAudioRoute("speaker");
    });
    expect(pcs[0].senders[0].track).toBe(mics.spk.track);
    expect(result.current.audio).toMatchObject({ current: "speaker", failed: false });
    await act(async () => {
      await mod.hangup();
    });
  });

  it("a device that will not open keeps the route and the call, and says so quietly", async () => {
    const { world, first } = stubMedia(ANDROID);
    world.refuse = "ear";
    const mod = await fresh();
    const { result } = await connectAsCallee(mod);

    await act(async () => {
      await mod.setAudioRoute("earpiece");
    });

    expect(result.current.audio).toMatchObject({ kind: "route", current: "speaker", busy: false, failed: true });
    expect(pcs[0].senders[0].track).toBe(first.track);
    expect(first.track.stop).not.toHaveBeenCalled();
    expect(result.current.phase).toBe("in_call");
    expect(result.current.lastError).toBeNull();
    expect(W.hits.reportCallFailure).toBeUndefined();
    expect(W.hits.hangupCall).toBeUndefined();

    // The next attempt that works clears the line.
    world.refuse = null;
    await act(async () => {
      await mod.setAudioRoute("earpiece");
    });
    expect(result.current.audio).toMatchObject({ current: "earpiece", failed: false });
    await act(async () => {
      await mod.hangup();
    });
  });

  it("choosing the route already in use opens nothing", async () => {
    const { getUserMedia } = stubMedia(ANDROID);
    const mod = await fresh();
    await connectAsCallee(mod);
    const before = getUserMedia.mock.calls.length;
    await act(async () => {
      await mod.setAudioRoute("speaker");
    });
    expect(getUserMedia.mock.calls.length).toBe(before);
    await act(async () => {
      await mod.hangup();
    });
  });

  it("a device list that loses the earpiece mid-call takes the switch away; getting it back brings it back", async () => {
    const { world } = stubMedia(ANDROID);
    const mod = await fresh();
    const { result } = await connectAsCallee(mod);
    expect(result.current.audio.kind).toBe("route");

    // Android 11 and below: Chrome drops the earpiece from its list while a
    // wired headset is in. (Android 12 keeps it, and shows a third choice.)
    world.list = [ANDROID[0], ANDROID[1], { kind: "audioinput", deviceId: "wired", label: "Wired headset" }];
    await act(async () => {
      world.changed.forEach((fn) => fn());
      await settle(3);
    });
    expect(result.current.audio.kind).toBe("none");

    world.list = ANDROID;
    await act(async () => {
      world.changed.forEach((fn) => fn());
      await settle(3);
    });
    expect(result.current.audio.kind).toBe("route");
    await act(async () => {
      await mod.hangup();
    });
  });

  it("the control goes with the call", async () => {
    stubMedia(ANDROID);
    const mod = await fresh();
    const { result } = await connectAsCallee(mod);
    expect(result.current.audio.kind).toBe("route");
    act(() => fire("call:ended", { call_id: "c1", status: "ENDED", reason: "hangup" }));
    expect(result.current.audio).toEqual({ kind: "none", busy: false, failed: false });
  });

  it("the recorder follows: its next part is recorded from the new microphone", async () => {
    class FakeRecorder {
      static made: FakeRecorder[] = [];
      static isTypeSupported = () => true;
      state = "inactive";
      ondataavailable: unknown = null;
      onstop: (() => void) | null = null;
      onerror: unknown = null;
      constructor(public stream: unknown) {
        FakeRecorder.made.push(this);
      }
      start() {
        this.state = "recording";
      }
      stop() {
        this.state = "inactive";
        queueMicrotask(() => this.onstop?.());
      }
    }
    vi.stubGlobal("MediaRecorder", FakeRecorder);
    const { first, mics } = stubMedia(ANDROID);
    const mod = await fresh();
    W.api.acceptCall = async () =>
      W.row({ status: "IN_CALL", connected_at: new Date().toISOString(), ice: W.ICE, recording_enabled: true });
    await connectAsCallee(mod);
    // These fake tracks cannot be cloned, so the recorder records the call's
    // own stream: the first recorder is on the first microphone.
    expect(FakeRecorder.made).toHaveLength(1);
    expect(FakeRecorder.made[0].stream).toBe(first.stream);

    await act(async () => {
      await mod.setAudioRoute("earpiece");
      await settle(3);
    });
    expect(FakeRecorder.made).toHaveLength(2);
    expect(FakeRecorder.made[1].stream).toBe(mics.ear.stream);
    expect(FakeRecorder.made[1].state).toBe("recording");
    expect(FakeRecorder.made[0].state).toBe("inactive");
    await act(async () => {
      await mod.hangup();
    });
  });
});

describe("the desktop's output device chooser", () => {
  /** jsdom has no setSinkId: give the prototype one, and the call's element. */
  function withSetSinkId(setSinkId: (id: string) => Promise<void>) {
    const proto = HTMLMediaElement.prototype as { setSinkId?: unknown };
    proto.setSinkId = async () => {};
    vi.stubGlobal("Audio", class {
      autoplay = false;
      srcObject: unknown = null;
      setAttribute() {}
      async play() {}
      pause() {}
      setSinkId = setSinkId;
    });
    return () => {
      delete proto.setSinkId;
    };
  }

  it("is offered where setSinkId exists and there is more than one output, starting on the system default", async () => {
    const undo = withSetSinkId(async () => {});
    try {
      stubMedia(DESKTOP);
      const mod = await fresh();
      const { result } = await connectAsCallee(mod);
      expect(result.current.audio).toEqual({
        kind: "output",
        outputs: [
          { deviceId: "", label: "" },
          { deviceId: "out1", label: "Speakers (Realtek)" },
          { deviceId: "out2", label: "Headset (Jabra)" },
        ],
        current: "",
        busy: false,
        failed: false,
      });
      await act(async () => {
        await mod.hangup();
      });
    } finally {
      undo();
    }
  });

  it("is not offered without setSinkId (Safari), whatever is listed", async () => {
    stubMedia(DESKTOP);
    const mod = await fresh();
    const { result } = await connectAsCallee(mod);
    expect(result.current.audio.kind).toBe("none");
    await act(async () => {
      await mod.hangup();
    });
  });

  it("choosing a device applies it to the call's audio element; a refusal keeps the one it had", async () => {
    const sink = vi.fn(async (id: string) => {
      if (id === "out1") throw new DOMException("gone", "NotFoundError");
    });
    const undo = withSetSinkId(sink);
    try {
      stubMedia(DESKTOP);
      const mod = await fresh();
      const { result } = await connectAsCallee(mod);

      await act(async () => {
        await mod.setAudioOutput("out2");
      });
      expect(sink).toHaveBeenLastCalledWith("out2");
      expect(result.current.audio).toMatchObject({ kind: "output", current: "out2", failed: false });

      await act(async () => {
        await mod.setAudioOutput("out1");
      });
      expect(result.current.audio).toMatchObject({ current: "out2", failed: true, busy: false });
      expect(result.current.phase).toBe("in_call");

      // A device the chooser never listed is not sent to the element at all.
      const calls = sink.mock.calls.length;
      await act(async () => {
        await mod.setAudioOutput("not-listed");
      });
      expect(sink.mock.calls.length).toBe(calls);
      await act(async () => {
        await mod.hangup();
      });
    } finally {
      undo();
    }
  });

  it("a chosen device that is unplugged sends the call back to the system default", async () => {
    const sink = vi.fn(async (_id: string) => {});
    const undo = withSetSinkId(sink);
    try {
      const { world } = stubMedia(DESKTOP);
      const mod = await fresh();
      const { result } = await connectAsCallee(mod);
      await act(async () => {
        await mod.setAudioOutput("out2");
      });

      world.list = [...DESKTOP.filter((d) => d.deviceId !== "out2"), { kind: "audiooutput", deviceId: "out3", label: "Monitor" }];
      await act(async () => {
        world.changed.forEach((fn) => fn());
        await settle(3);
      });
      expect(sink).toHaveBeenLastCalledWith("");
      expect(result.current.audio).toMatchObject({ kind: "output", current: "" });
      await act(async () => {
        await mod.hangup();
      });
    } finally {
      undo();
    }
  });

  it("a device list that comes back empty moves nothing: the chosen output stays", async () => {
    const sink = vi.fn(async (_id: string) => {});
    const undo = withSetSinkId(sink);
    try {
      const { world } = stubMedia(DESKTOP);
      const mod = await fresh();
      await connectAsCallee(mod);
      await act(async () => {
        await mod.setAudioOutput("out2");
      });
      const calls = sink.mock.calls.length;

      world.list = [];
      await act(async () => {
        world.changed.forEach((fn) => fn());
        await settle(3);
      });
      expect(sink.mock.calls.length).toBe(calls);
      expect(sink).toHaveBeenLastCalledWith("out2");
      await act(async () => {
        await mod.hangup();
      });
    } finally {
      undo();
    }
  });
});

/* ── The ring window never ends an answered call ─────────────────────────── */

/**
 * Dial, under fake timers. The fake peer connection's "network" is a
 * macrotask, so the clock is moved a little for the offer to be minted.
 */
async function dialOut(mod: Awaited<ReturnType<typeof fresh>>) {
  act(() => mod.wireCallSocket());
  const hook = renderHook(() => mod.useCall());
  await act(async () => {
    const dialled = mod.dial("g1", "Aïcha");
    await vi.advanceTimersByTimeAsync(50);
    await dialled;
  });
  return hook;
}

/** What the server says about an answered call, whenever it is asked. */
const answeredRow = () => W.row({ status: "IN_CALL", connected_at: new Date().toISOString() });

/**
 * The defect: the caller's sixty-second ring countdown was never stopped when
 * the callee answered. At zero it re-read the row, found IN_CALL rather than
 * RINGING, took that for "the ring is over" and stopped the engine, so every
 * answered call died sixty seconds after the caller pressed Call. The server
 * was never told; the other side tried to reconnect for twenty seconds and
 * reported "Connection failed". Every helper above this block connects as the
 * CALLEE, whose countdown answer() does stop, which is how it went unseen.
 */
describe("the ring window never ends an answered call", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("the caller is still on the call long after the sixty seconds the ring was given", async () => {
    const mod = await fresh();
    W.api.getCall = async () => answeredRow();
    const { result } = await dialOut(mod);
    expect(result.current.phase).toBe("outgoing");

    // Ten seconds of ringing, then they answer and the media comes up.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    await act(async () => {
      fire("call:accepted", { call_id: "c1" });
      fire("call:answer", { call_id: "c1", sdp: "answer-remote-1" });
      await vi.advanceTimersByTimeAsync(50);
      pcs[0].setIceState("connected");
      await vi.advanceTimersByTimeAsync(50);
    });
    expect(result.current.phase).toBe("in_call");

    // Past the ring window, past its grace, and then some.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000 + mod.RING_EXPIRY_GRACE_MS + 30_000);
    });
    expect(result.current.phase).toBe("in_call");
    expect(pcs[0].closed).toBe(false);
    expect(W.hits.hangupCall || 0).toBe(0);
    expect(W.hits.reportCallFailure || 0).toBe(0);

    await act(async () => {
      await mod.hangup();
    });
    expect(result.current.phase).toBe("ended");
    expect(result.current.endedReason).toBe("hangup");
  });

  it("media coming up ends the ring by itself, when call:accepted never reached this tab", async () => {
    const mod = await fresh();
    W.api.getCall = async () => answeredRow();
    const { result } = await dialOut(mod);

    await act(async () => {
      fire("call:answer", { call_id: "c1", sdp: "answer-remote-1" });
      await vi.advanceTimersByTimeAsync(50);
      pcs[0].setIceState("connected");
      await vi.advanceTimersByTimeAsync(50);
    });
    expect(result.current.phase).toBe("in_call");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000 + mod.RING_EXPIRY_GRACE_MS + 30_000);
    });
    expect(result.current.phase).toBe("in_call");
    expect(pcs[0].closed).toBe(false);

    await act(async () => {
      await mod.hangup();
    });
  });

  it("answered but not connected yet when the ring window closes: it is left to connect, not ended", async () => {
    const mod = await fresh();
    W.api.getCall = async () => answeredRow();
    const { result } = await dialOut(mod);

    // Nothing reaches this tab: its socket is away. The row says IN_CALL.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(result.current.phase).toBe("connecting");
    expect(pcs[0].closed).toBe(false);

    // The media arrives late: the call is simply on.
    await act(async () => {
      fire("call:answer", { call_id: "c1", sdp: "answer-remote-1" });
      await vi.advanceTimersByTimeAsync(50);
      pcs[0].setIceState("connected");
      await vi.advanceTimersByTimeAsync(50);
    });
    expect(result.current.phase).toBe("in_call");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(mod.RING_EXPIRY_GRACE_MS * 3);
    });
    expect(result.current.phase).toBe("in_call");

    await act(async () => {
      await mod.hangup();
    });
  });

  it("answered, never connected, and the row closes with nobody telling this tab: it follows the row", async () => {
    const mod = await fresh();
    W.api.getCall = async () => answeredRow();
    const { result } = await dialOut(mod);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(result.current.phase).toBe("connecting");

    // The other side gave up on the media and the server closed the row. No
    // terminal event arrives here (the socket is still away).
    W.api.getCall = async () => W.row({ status: "FAILED", end_reason: "ice_failed" });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(mod.RING_EXPIRY_GRACE_MS);
    });
    expect(result.current.phase).toBe("ended");
    expect(result.current.endedReason).toBe("ice_failed");
    expect(pcs[0].closed).toBe(true);
  });

  it("a ring nobody answered still ends at the end of its window", async () => {
    const mod = await fresh();
    // The default row for a read: NO_ANSWER.
    const { result } = await dialOut(mod);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(result.current.phase).toBe("ended");
    expect(result.current.endedReason).toBe("no_answer");
  });
});

/**
 * The second defect from the same field test: End Call that did nothing. The
 * hang-up was refused (the row had already closed) and the screen waited for a
 * terminal event to tell it so, over a socket that was down. The strip stayed
 * up, on "Calling…", with a button that could not end anything.
 */
describe("End Call always ends the call on this screen", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("a hang-up the server refuses, because the row already closed, still ends it here", async () => {
    const mod = await fresh();
    const { ApiError } = await import("@/lib/api-client");
    W.api.hangupCall = async () => {
      throw new ApiError("CALL_MOVED_ON", "This call has already ended", 409);
    };
    const { result } = await dialOut(mod);
    expect(result.current.phase).toBe("outgoing");

    await act(async () => {
      await mod.hangup();
    });
    expect(result.current.phase).toBe("ended");
    expect(result.current.endedReason).toBe("hangup");
    expect(pcs[0].closed).toBe(true);

    // ...and the strip goes, as after any ended call.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4_000);
    });
    expect(result.current.phase).toBe("idle");
  });

  it("a hang-up that cannot reach the server at all still ends it here", async () => {
    const mod = await fresh();
    W.api.hangupCall = async () => {
      throw new Error("Network Error");
    };
    const { result } = await dialOut(mod);

    await act(async () => {
      await mod.hangup();
    });
    expect(result.current.phase).toBe("ended");
    expect(result.current.endedReason).toBe("hangup");
  });

  it("the row's own ending, when it does arrive, replaces the local one", async () => {
    const mod = await fresh();
    const { ApiError } = await import("@/lib/api-client");
    W.api.hangupCall = async () => {
      throw new ApiError("CALL_MOVED_ON", "This call has already ended", 409);
    };
    const { result } = await dialOut(mod);
    await act(async () => {
      await mod.hangup();
    });
    act(() => fire("call:ended", { call_id: "c1", status: "FAILED", reason: "ice_failed" }));
    expect(result.current.phase).toBe("ended");
    expect(result.current.endedReason).toBe("ice_failed");
  });
});

/* ── CALL-04: the caller hears the other phone ring ──────────────────────── */

describe("the caller's ringback (CALL-04)", () => {
  async function dialOut() {
    const mod = await fresh();
    const rb = await import("./ringback");
    act(() => mod.wireCallSocket());
    const { result } = renderHook(() => mod.useCall());
    await act(async () => {
      await mod.dial("g1", "Aïcha");
      await settle();
    });
    expect(result.current.phase).toBe("outgoing");
    expect(rb.isRingbackPlaying()).toBe(true);
    return { mod, rb, result };
  }

  it("plays while the other phone rings and stops the moment it is answered", async () => {
    const { rb, result } = await dialOut();
    act(() => fire("call:accepted", { call_id: "c1" }));
    expect(result.current.phase).toBe("connecting");
    expect(rb.isRingbackPlaying()).toBe(false);
  });

  it("stops when the other side declines or never answers", async () => {
    const { rb, result } = await dialOut();
    act(() =>
      fire("call:ended", {
        call_id: "c1", status: "DECLINED", reason: "declined", duration_seconds: 0,
        ended_at: new Date().toISOString(),
      }),
    );
    expect(result.current.phase).toBe("ended");
    expect(rb.isRingbackPlaying()).toBe(false);
  });

  it("stops when the caller cancels", async () => {
    const { mod, rb } = await dialOut();
    await act(async () => {
      await mod.hangup();
    });
    expect(rb.isRingbackPlaying()).toBe(false);
  });

  it("never plays for the person being called", async () => {
    const mod = await fresh();
    const rb = await import("./ringback");
    act(() => mod.wireCallSocket());
    const { result } = renderHook(() => mod.useCall());
    await ringIn();
    expect(result.current.phase).toBe("incoming");
    expect(rb.isRingbackPlaying()).toBe(false);
  });
});
