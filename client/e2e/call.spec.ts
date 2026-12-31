/**
 * 1:1 voice calls, end to end, in a real browser (Smart Comms PR-1).
 *
 * WHAT IS REAL HERE, because it matters to what this test can claim:
 *
 *   · the WEBRTC MEDIA PATH is real. The dialer's engine runs for real
 *     (Chromium's fake mic feeds it), and the "callee" is a second
 *     RTCPeerConnection created IN THE PAGE, negotiating a genuine
 *     offer/answer exchange over the faked signaling socket. When the
 *     in-call timer appears, a real peer connection has really connected —
 *     this is not a mocked "connected" flag.
 *
 *   · the SIGNALING TRANSPORT is faked at the socket boundary. A real
 *     backend needs Postgres, Redis and a coturn; the fixtures file already
 *     established the bargain that an e2e fakes the server and tests the
 *     client. The fake speaks engine.io's wire format (open packet, `40`
 *     namespace connect, `42` event frames), which is exactly what the
 *     production server emits — if the client stops speaking that format,
 *     this test goes red.
 *
 * The three claims: the phone affordance dials (offer goes out over the
 * socket), the call reaches in-call with real media (timer), and hang-up
 * tears the session down through the server row.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test, expect, type Page, type WebSocketRoute } from "@playwright/test";
import { fakeApi, seedSession } from "./fixtures";

test.use({
  launchOptions: {
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
  },
  permissions: ["microphone", "notifications"],
});

/** The partner on the faked DIRECT channel. */
const PARTNER = { user_id: "u-9", name: "Aïcha Diallo" };
const CHANNEL = {
  group_id: "ch-e2e-1",
  name: PARTNER.name,
  kind: "DIRECT",
  member_count: 2,
  created_at: "2026-08-01T09:00:00.000Z",
  is_pinned: false,
  is_muted: false,
  unread: 0,
  partner_user_id: PARTNER.user_id,
  partner_avatar_ref: null,
  /* Three days ago — the day-first "Last seen DD/MM/YYYY at HH:MM" form, not
     today/yesterday, so the assertion proves the DATE shape is day-first. */
  partner_last_seen_at: new Date(Date.now() - 3 * 86_400_000).toISOString(),
};

const ICE_EMPTY = { iceServers: [] as unknown[], turnConfigured: false };
function callRow(status: string, extra: Record<string, unknown> = {}) {
  return {
    call_id: "call-e2e-1",
    group_id: CHANNEL.group_id,
    caller_id: "u-1",
    callee_id: PARTNER.user_id,
    status,
    started_at: new Date().toISOString(),
    ...extra,
  };
}

type Frame = [string, unknown];

/** The key to this one call, which dial and answer hand out: what a locked page
 *  has left when its session is gone. */
const CALL_KEY = "key-of-this-call";

/**
 * The fake comms server: a socket.io (engine.io v4) endpoint in the page's
 * origin, plus the call REST surface. Returns a handle that records what the
 * client EMITTED (`next("call:offer")`) and lets the test deliver server
 * events (`tell("call:answer", …)`).
 */
async function fakeComms(
  page: Page,
  opts: {
    pingIntervalMs?: number;
    pendingSummaries?: unknown[];
    /** Every client→server event, for a test that relays between two pages. */
    onEmit?: (event: string, payload: unknown) => void;
    /** What GET /calls/ringing answers (the ringing read, audit A13). */
    ringing?: unknown[];
    /** This person is on a call, on another of their devices. */
    elsewhere?: boolean;
    /** The row accept answers with (a different callee, say). */
    acceptRow?: () => Record<string, unknown>;
    /** The design the company chose in Settings → Calls. */
    callScreen?: "route" | "portrait";
  } = {},
) {
  const emitted: Frame[] = [];
  let dials = 0;
  /** The recorded parts this tab uploaded (the file bytes), and its declarations. */
  const recordedParts: Buffer[] = [];
  const completes: unknown[] = [];
  /** What was asked with the call's own key. */
  const byKey: Array<{ act: string; auth: string }> = [];
  const pending: Array<(f: Frame) => void> = [];
  let ws: WebSocketRoute | null = null;
  const unsent: string[] = []; // server→client frames queued before connect

  /** The call this page's person is on, as the server's row has it. */
  let live: Record<string, unknown> | null = opts.elsewhere
    ? { ...callRow("IN_CALL", { connected_at: new Date().toISOString() }), side: "caller", since: new Date().toISOString(), callee_name: PARTNER.name }
    : null;
  const tell = (event: string, payload: unknown) => {
    if (event === "call:accepted" && live) live = { ...live, status: "IN_CALL", connected_at: new Date().toISOString() };
    if (event === "call:ended") live = null;
    const frame = `42${JSON.stringify([event, payload])}`;
    if (ws) ws.send(frame);
    else unsent.push(frame);
  };
  const next = (event: string, timeout = 10_000) =>
    new Promise<unknown>((resolve, reject) => {
      const found = emitted.find(([e]) => e === event);
      if (found) return resolve(found[1]);
      const t = setTimeout(() => reject(new Error(`no ${event} frame within ${timeout}ms`)), timeout);
      pending.push((f) => {
        clearTimeout(t);
        resolve(f[1]);
      });
    });

  // Client→server ICE candidates can trickle in before the answering peer
  // connection exists; buffer them here and drain on demand.
  const remoteCandidates: unknown[] = [];

  // Anchored: same-origin socket.io path only — a regex that could match
  // anywhere would route WS frames from ANY host through this fake.
  await page.routeWebSocket(/^wss?:\/\/[^/]+\/socket\.io\//, (route) => {
    ws = route;
    // engine.io open packet, then the socket.io namespace connect ack.
    route.send(
      `0${JSON.stringify({ sid: "sv-e2e", upgrades: [], pingInterval: opts.pingIntervalMs ?? 25000, pingTimeout: 20000 })}`,
    );
    for (const f of unsent.splice(0)) route.send(f);
    route.onMessage((message) => {
      const text = typeof message === "string" ? message : String(message);
      if (text === "40" || text.startsWith("40")) {
        route.send(`40{"sid":"ns-e2e"}`);
        return;
      }
      if (text.startsWith("42")) {
        let parsed: Frame;
        try {
          parsed = JSON.parse(text.slice(2)) as Frame;
        } catch {
          /* @silent:parse — a frame that is not JSON is not an event the
             protocol can carry; dropping it is what the real server does. */
          return;
        }
        const [event, payload] = parsed;
        opts.onEmit?.(event, payload);
        if (event === "call:ice") {
          remoteCandidates.push((payload as { candidate: unknown }).candidate);
          return;
        }
        emitted.push(parsed);
        const woke = pending.shift();
        if (woke) woke(parsed);
      }
      // `2` pings are answered by the client itself; joins (`channel:join`)
      // need no reply in production either.
    });
  });

  /* The call REST surface — the row is the server's word in this test. */
  let sawHangup = false;
  let sawDecline = false;
  let sawAccept = false;
  // What `GET /calls/:id` answers with. PR-3's deep-link tests set this: the
  // whole point of the expired-push path is that the ROW, not the socket,
  // decides whether there is still a ring to show.
  let rowForGet: Record<string, unknown> = callRow("NO_ANSWER", { end_reason: "no_answer" });
  await page.route("**/api/tenant/smartcomm/**", async (route) => {
    const req = route.request();
    let path = new URL(req.url()).pathname.replace("/api/tenant/smartcomm", "");
    const method = req.method();
    // The same call by its own key: no id in the address, and the same acts.
    if (path === "/held-call" || path.startsWith("/held-call/")) {
      const act = path.slice("/held-call".length);
      byKey.push({ act: `${method} ${act || "/"}`, auth: req.headers()["authorization"] || "" });
      path = `/calls/call-e2e-1${act}`;
    }
    if (path === "/channels" && method === "GET") {
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([CHANNEL]) });
    }
    if (path === "/colleagues") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify([
          { user_id: PARTNER.user_id, full_name: PARTNER.name, email: "aicha@smartls.test", avatar_ref: null, last_seen_at: CHANNEL.partner_last_seen_at },
        ]),
      });
    }
    // PR-6 (F10): what the app may offer, and the company's call screen.
    if (path === "/calls/capabilities" && method === "GET") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ calls: true, can_dial: true, recording: true, settings_admin: false, call_screen: opts.callScreen ?? "route" }),
      });
    }
    // The call reads the other person's card, for their photo and when they
    // were last seen.
    if (path === `/people/${PARTNER.user_id}` && method === "GET") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ user_id: PARTNER.user_id, full_name: PARTNER.name, avatar_ref: null, last_seen_at: CHANNEL.partner_last_seen_at }),
      });
    }
    if (path === "/calls/ringing" && method === "GET") {
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(opts.ringing ?? []) });
    }
    // Which call am I on? A page asks on every return to view, and lets go of a
    // call the server says is over: so this answers as the server would.
    if (path === "/calls/current" && method === "GET") {
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: live }) });
    }
    if (path === "/calls" && method === "POST") {
      dials += 1;
      live = { ...callRow("RINGING"), side: "caller", since: new Date().toISOString() };
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ...callRow("RINGING"), ice: ICE_EMPTY, call_key: CALL_KEY }),
      });
    }
    if (/^\/calls\/[^/]+\/recording$/.test(path) && method === "POST") {
      recordedParts.push(multipartFile(req.postDataBuffer(), req.headers()["content-type"] || ""));
      return route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ data: {} }) });
    }
    if (/^\/calls\/[^/]+\/recording\/complete$/.test(path) && method === "POST") {
      completes.push(req.postDataJSON());
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: {} }) });
    }
    if (path === `/channels/${CHANNEL.group_id}/messages` && method === "GET" && opts.pendingSummaries) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ group_id: CHANNEL.group_id, messages: [], pending_call_summaries: opts.pendingSummaries }),
      });
    }
    if (/^\/calls\/[^/]+\/summary$/.test(path) && method === "GET") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          call_id: rowForGet.call_id,
          transcription_state: "CERTIFIED",
          transcription_error: null,
          recording_enabled: true,
          is_caller: true,
          summary: {
            summary_id: "s-e2e", summary_text: "We agreed the Friday delivery.",
            key_points: [], follow_ups: [], language: "en", provenance: "groq",
            draft_status: "PENDING_REVIEW", sent_message_id: null,
            update_available: false, update_message_id: null, regenerate_count: 0,
          },
        }),
      });
    }
    if (/^\/calls\/[^/]+\/alive$/.test(path) && method === "POST") {
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: { status: live?.status ?? "ENDED" } }) });
    }
    if (/^\/calls\/[^/]+$/.test(path) && method === "GET") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(live ?? rowForGet),
      });
    }
    if (/^\/calls\/[^/]+\/accept$/.test(path) && method === "POST") {
      sawAccept = true;
      live = { ...callRow("IN_CALL", { connected_at: new Date().toISOString() }), side: "callee", since: new Date().toISOString() };
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(opts.acceptRow?.() ?? callRow("IN_CALL", { connected_at: new Date().toISOString(), ice: ICE_EMPTY })),
      });
    }
    if (/^\/calls\/[^/]+\/hangup$/.test(path) && method === "POST") {
      sawHangup = true;
      live = null;
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(callRow("ENDED", { end_reason: "hangup", ended_at: new Date().toISOString(), duration_seconds: 2 })),
      });
    }
    if (/^\/calls\/[^/]+\/decline$/.test(path) && method === "POST") {
      sawDecline = true;
      live = null;
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(callRow("DECLINED", { end_reason: "declined" })),
      });
    }
    return route.fallback();
  });

  return {
    tell,
    next,
    drainRemoteCandidates: () => remoteCandidates.splice(0),
    sawHangup: () => sawHangup,
    sawDecline: () => sawDecline,
    sawAccept: () => sawAccept,
    dials: () => dials,
    recordedParts: () => recordedParts,
    completes: () => completes,
    byKey: () => byKey,
    setRowForGet: (row: Record<string, unknown>) => {
      rowForGet = row;
    },
  };
}

/** The one file in a multipart/form-data body. */
function multipartFile(body: Buffer | null, contentType: string): Buffer {
  const boundary = /boundary=([^;]+)/.exec(contentType)?.[1];
  if (!body || !boundary) return Buffer.alloc(0);
  const delimiter = Buffer.from(`--${boundary}`);
  let at = body.indexOf(delimiter);
  while (at !== -1) {
    const next = body.indexOf(delimiter, at + delimiter.length);
    if (next === -1) break;
    const section = body.subarray(at + delimiter.length, next);
    const headerEnd = section.indexOf("\r\n\r\n");
    const headers = section.subarray(0, headerEnd).toString("latin1");
    if (/filename=/.test(headers)) return section.subarray(headerEnd + 4, section.length - 2);
    at = next;
  }
  return Buffer.alloc(0);
}

/** Decode each recording on its own in the page, as a player or provider would. */
async function decodeEach(page: Page, files: Buffer[]) {
  return page.evaluate(async (b64s) => {
    const out: Array<{ ok: boolean; seconds?: number; peak?: number; error?: string }> = [];
    for (const b64 of b64s) {
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const ctx = new OfflineAudioContext(1, 48_000, 48_000);
      try {
        const audio = await ctx.decodeAudioData(bytes.buffer);
        // The loudest it gets, once the first moment is past.
        const heard = audio.getChannelData(0).subarray(Math.floor(audio.sampleRate * 0.5));
        const peak = heard.reduce((most, x) => Math.max(most, Math.abs(x)), 0);
        out.push({ ok: true, seconds: audio.duration, peak });
      } catch (e) {
        out.push({ ok: false, error: String(e) });
      }
    }
    return out;
  }, files.map((f) => f.toString("base64")));
}

/** Create the answering peer connection IN THE PAGE and return its answer SDP. */
async function createCallee(page: Page, offerSdp: string): Promise<string> {
  return page.evaluate(async (offer) => {
    const w = window as unknown as {
      __callee?: RTCPeerConnection;
      __calleeCands?: RTCIceCandidateInit[];
    };
    const pc = new RTCPeerConnection({ iceServers: [] });
    w.__callee = pc;
    w.__calleeCands = [];
    pc.onicecandidate = (e) => {
      if (e.candidate) w.__calleeCands!.push(e.candidate.toJSON());
    };
    pc.addTransceiver("audio", { direction: "recvonly" });
    await pc.setRemoteDescription({ type: "offer", sdp: offer });
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    return pc.localDescription!.sdp;
  }, offerSdp);
}

/** Feed the callee's own candidates back over the (faked) server, and the
 *  dialer's buffered candidates into the callee PC. Both directions, every
 *  pump — trickle order is not guaranteed on either side. */
async function pumpCandidates(page: Page, comms: Awaited<ReturnType<typeof fakeComms>>) {
  const cands = await page.evaluate(() => {
    const w = window as unknown as { __calleeCands?: RTCIceCandidateInit[] };
    return (w.__calleeCands || []).splice(0);
  });
  for (const c of cands) comms.tell("call:ice", { call_id: "call-e2e-1", candidate: c });
  const incoming = comms.drainRemoteCandidates();
  if (incoming.length) {
    await page.evaluate((list) => {
      const w = window as unknown as { __callee?: RTCPeerConnection };
      return Promise.all(
        (list as RTCIceCandidateInit[]).map((c) => w.__callee!.addIceCandidate(c)),
      );
    }, incoming);
  }
}

test("dial → the offer goes out → real media connects → hang-up closes it", async ({ page }) => {
  await seedSession(page);
  await fakeApi(page);
  const comms = await fakeComms(page);

  await page.goto("/comms?channel=ch-e2e-1");

  // The offline partner's row carries the honest floor: day-first, under the
  // name in the list. 3 days ago → the DD/MM/YYYY form, never invented.
  await expect(page.getByText(/Last seen \d{2}\/\d{2}\/\d{4} at \d{2}:\d{2}/).first()).toBeVisible();

  // Dial from the thread header affordance.
  await page.getByRole("button", { name: "Start a voice call" }).first().click();
  // PR-6 (O4): in the call's own conversation the call is the thread strip;
  // the full call screen (timer, quality, microphone) is one tap away.
  await page.getByRole("button", { name: "Open the Call" }).click();
  await expect(page.getByText("Calling…")).toBeVisible();
  await expect(page.getByText(PARTNER.name).first()).toBeVisible();

  // The engine minted a REAL offer and the session sent it over the socket.
  const offer = (await comms.next("call:offer")) as { callId: string; sdp: string };
  expect(offer.sdp).toContain("v=0");
  expect(offer.callId).toBe("call-e2e-1");

  // The partner answers — a real second peer connection, in this page.
  const answerSdp = await createCallee(page, offer.sdp);
  comms.tell("call:accepted", { call_id: "call-e2e-1", by: { user_id: PARTNER.user_id } });
  comms.tell("call:answer", { call_id: "call-e2e-1", sdp: answerSdp });

  // Cross ICE candidates both ways until the media path is up.
  await expect
    .poll(
      async () => {
      await pumpCandidates(page, comms);
      const state = await page.evaluate(() => {
        const w = window as unknown as { __callee?: RTCPeerConnection };
        return w.__callee?.iceConnectionState || "new";
      });
        return state;
      },
      { timeout: 15_000 },
    )
    .toBe("connected");

  // In-call: the phase the ROW cannot fake — real ICE connected on the
  // dialer's engine is what flips the overlay to the timer.
  await expect(page.getByRole("timer")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("button", { name: "Mute" })).toBeVisible();

  // Hang up: server row first, overlay gone after.
  await page.getByRole("button", { name: "End Call" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0, { timeout: 10_000 });
  expect(comms.sawHangup()).toBe(true);
});

test("an incoming ring shows who is calling; declining closes it", async ({ page }) => {
  await seedSession(page);
  await fakeApi(page);
  const comms = await fakeComms(page);

  await page.goto("/comms?channel=ch-e2e-1");
  await expect(page.getByText(PARTNER.name).first()).toBeVisible();

  // The server rings this tab.
  comms.tell("call:ringing", {
    call_id: "call-e2e-2",
    from: { user_id: PARTNER.user_id, name: PARTNER.name },
    ring_timeout_s: 60,
  });

  const ring = page.getByRole("alertdialog");
  await expect(ring).toBeVisible();
  await expect(ring.getByText("Aïcha Diallo", { exact: true })).toBeVisible();
  await expect(ring.getByText("Incoming voice call")).toBeVisible();
  await expect(ring.getByText("Decline")).toBeVisible();

  await ring.getByRole("button", { name: "Decline" }).click();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  expect(comms.sawDecline()).toBe(true);
});

/* ── PR-3: ring acknowledgement, background/resume, the deep link ─────────── */

/**
 * Take the tab to the background and back, the way the corridor use case does
 * it: the phone locks, the PWA is hidden, the screen comes back.
 *
 * Playwright cannot background a tab the way a phone can, so the two DOCUMENT
 * facts the client reads are driven directly — `visibilityState` and `hidden` —
 * plus the event that announces the change. Everything downstream of them is
 * real: the socket stays connected, the peer connection stays up, and the
 * session's own state machine is what has to survive.
 */
async function setVisibility(page: Page, state: "hidden" | "visible") {
  await page.evaluate((s) => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => s });
    Object.defineProperty(document, "hidden", { configurable: true, get: () => s === "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
  }, state);
}

test("a call survives the tab going to the background and coming back", async ({ page }) => {
  await seedSession(page);
  await fakeApi(page);
  const comms = await fakeComms(page);

  await page.goto("/comms?channel=ch-e2e-1");
  await page.getByRole("button", { name: "Start a voice call" }).first().click();
  // PR-6 (O4): in the call's own conversation the call is the thread strip;
  // the full call screen (timer, quality, microphone) is one tap away.
  await page.getByRole("button", { name: "Open the Call" }).click();
  const offer = (await comms.next("call:offer")) as { callId: string; sdp: string };
  const answerSdp = await createCallee(page, offer.sdp);
  comms.tell("call:accepted", { call_id: "call-e2e-1", by: { user_id: PARTNER.user_id } });
  comms.tell("call:answer", { call_id: "call-e2e-1", sdp: answerSdp });

  await expect
    .poll(
      async () => {
        await pumpCandidates(page, comms);
        return page.evaluate(() => {
          const w = window as unknown as { __callee?: RTCPeerConnection };
          return w.__callee?.iceConnectionState || "new";
        });
      },
      { timeout: 15_000 },
    )
    .toBe("connected");
  await expect(page.getByRole("timer")).toBeVisible({ timeout: 15_000 });

  // Background: the tab is hidden, the media path is not touched by us, and the
  // session must NOT tear the call down for it.
  await setVisibility(page, "hidden");
  await page.waitForTimeout(1500);
  await setVisibility(page, "visible");

  // Still in the call, still counting, and honest about the link: the quality
  // dot is read from REAL getStats() samples, so its presence is the proof the
  // sampler survived the round trip.
  await expect(page.getByRole("timer")).toBeVisible();
  await expect(page.getByText(/^(Good|Fair|Poor) connection$/)).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText("Reconnecting…")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Mute" })).toBeVisible();

  // And it still ends the normal way.
  await page.getByRole("button", { name: "End Call" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0, { timeout: 10_000 });
  expect(comms.sawHangup()).toBe(true);
});

test("a ring is acknowledged on the socket channel (the ring-channel metric)", async ({ page }) => {
  await seedSession(page);
  await fakeApi(page);
  const comms = await fakeComms(page);

  await page.goto("/comms?channel=ch-e2e-1");
  await expect(page.getByText(PARTNER.name).first()).toBeVisible();

  comms.tell("call:ringing", {
    call_id: "call-e2e-3",
    from: { user_id: PARTNER.user_id, name: PARTNER.name },
    ring_timeout_s: 60,
  });
  await expect(page.getByRole("alertdialog")).toBeVisible();

  // A visible tab rings in-app, so the channel it reports is `socket`. Since
  // PR-4 the ack only feeds the metric: it stops no other device ringing.
  const ack = (await comms.next("call:ring_ack")) as { callId: string; channel: string };
  expect(ack.callId).toBe("call-e2e-3");
  expect(ack.channel).toBe("socket");
});

test("an expired push opens the redial path, not a ring for a call that is over", async ({ page }) => {
  await seedSession(page);
  await fakeApi(page);
  const comms = await fakeComms(page);
  // The row says the 60-second window is long gone.
  comms.setRowForGet(callRow("NO_ANSWER", { end_reason: "no_answer", callee_id: "u-1" }));

  await page.goto("/comms?ring=8f2f5a1e-3c22-4a53-9a2b-6e0f2c9d1a44&act=accept");

  // No fake ring: an honest line and a way to call back.
  await expect(page.getByText("That call has already ended")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole("alertdialog")).toHaveCount(0);

  await page.getByRole("button", { name: "Call Again" }).click();
  await expect(page.getByText("Calling…")).toBeVisible({ timeout: 10_000 });
  const offer = (await comms.next("call:offer")) as { sdp: string };
  expect(offer.sdp).toContain("v=0");
});

test("an old summary-notification link (?call=) opens the call's page, never a ring or a redial", async ({ page }) => {
  // Calls audit A6: the summary push used to link /comms?call=<id>, which the
  // app read as a ring, and offered "Call again" for a call nobody missed.
  await seedSession(page);
  await fakeApi(page);
  const comms = await fakeComms(page);
  const id = "8f2f5a1e-3c22-4a53-9a2b-6e0f2c9d1a44";
  comms.setRowForGet(callRow("ENDED", {
    call_id: id, end_reason: "hangup", duration_seconds: 312,
    caller_name: "E2E User", callee_name: PARTNER.name, recording_enabled: true,
  }));

  await page.goto(`/comms?call=${id}`);

  await expect(page).toHaveURL(new RegExp(`/comms/calls/${id}$`));
  await expect(page.getByRole("heading", { name: `Call with ${PARTNER.name}` })).toBeVisible();
  await expect(page.getByLabel("Summary", { exact: true })).toHaveValue("We agreed the Friday delivery.");
  await expect(page.getByText("That call has already ended")).toHaveCount(0);
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
});

/* ── Calls audit PR-2: the recorder and the pinned draft ─────────────────── */

test("every recorded part decodes on its own (audit A3)", async ({ page }) => {
  // The part boundary is a 120 s timer; the fake clock moves it, the fake
  // microphone and MediaRecorder are Chromium's own. A long ping interval
  // keeps the fast-forward from looking like a dead socket.
  await page.clock.install();
  await seedSession(page);
  await fakeApi(page);
  const comms = await fakeComms(page, { pingIntervalMs: 60 * 60 * 1000 });

  await page.goto("/comms?channel=ch-e2e-1");
  await page.getByRole("button", { name: "Start a voice call" }).first().click();
  // PR-6 (O4): in the call's own conversation the call is the thread strip;
  // the full call screen (timer, quality, microphone) is one tap away.
  await page.getByRole("button", { name: "Open the Call" }).click();
  const offer = (await comms.next("call:offer")) as { callId: string; sdp: string };
  const answerSdp = await createCallee(page, offer.sdp);
  comms.tell("call:accepted", { call_id: "call-e2e-1", by: { user_id: PARTNER.user_id } });
  comms.tell("call:answer", { call_id: "call-e2e-1", sdp: answerSdp });
  await expect
    .poll(
      async () => {
        await pumpCandidates(page, comms);
        return page.evaluate(() => (window as unknown as { __callee?: RTCPeerConnection }).__callee?.iceConnectionState || "new");
      },
      { timeout: 15_000 },
    )
    .toBe("connected");
  await expect(page.getByRole("timer")).toBeVisible({ timeout: 15_000 });

  // Two part boundaries, each after real audio, then hang up for the third.
  // The second part is spoken on mute, from beginning to end.
  for (let i = 1; i <= 2; i += 1) {
    if (i === 2) await page.getByRole("button", { name: "Mute", exact: true }).click();
    await page.waitForTimeout(1500);
    await page.clock.fastForward(120_000);
    await expect.poll(() => comms.recordedParts().length, { timeout: 10_000 }).toBe(i);
  }
  await page.getByRole("button", { name: "Unmute" }).click();
  await page.waitForTimeout(1500);
  await page.getByRole("button", { name: "End Call" }).click();
  await expect.poll(() => comms.completes().length, { timeout: 15_000 }).toBe(1);

  const parts = comms.recordedParts();
  expect(parts).toHaveLength(3);
  expect(comms.completes()[0]).toEqual({ side: "caller", parts: 3 });
  for (const p of parts) expect([...p.subarray(0, 4)]).toEqual([0x1a, 0x45, 0xdf, 0xa3]);
  const decoded = await decodeEach(page, parts);
  expect(decoded.map((d) => d.ok)).toEqual([true, true, true]);
  for (const d of decoded) expect(d.seconds).toBeGreaterThan(0.5);
  // What is said on mute is not in the recording (owner, 29/12/2026).
  expect(decoded[0].peak).toBeGreaterThan(0.05);
  expect(decoded[1].peak).toBeLessThan(0.001);
  expect(decoded[2].peak).toBeGreaterThan(0.05);

  // Control: a chunk cut from the middle of one continuous recording (what
  // the old recorder uploaded as part 2) does not decode.
  const headerless = readFileSync(fileURLToPath(new URL("../../tests/fixtures/audio/chrome-opus-headerless.webm", import.meta.url)));
  expect((await decodeEach(page, [headerless]))[0].ok).toBe(false);
});

test("the summary link opens the conversation with the draft pinned above the composer (O3)", async ({ page }) => {
  await seedSession(page);
  await fakeApi(page);
  await fakeComms(page, {
    pendingSummaries: [{
      call_id: "call-e2e-1", drafted_at: "2026-09-24T13:06:00.000Z", started_at: "2026-09-24T13:00:00.000Z",
      ended_at: "2026-09-24T13:10:12.000Z", duration_seconds: 612, provenance: "groq", transcription_state: "CERTIFIED",
    }],
  });

  await page.goto("/comms?channel=ch-e2e-1&summary=call-e2e-1");

  const pinned = page.getByRole("region", { name: "Call Summary: Review & Send" });
  await expect(pinned).toBeVisible();
  await expect(pinned.getByLabel("Summary", { exact: true })).toHaveValue("We agreed the Friday delivery.");
  await expect(pinned.getByRole("button", { name: /Send to Conversation/ })).toBeVisible();
  await expect(pinned.getByRole("button", { name: "Hide" })).toHaveAttribute("aria-expanded", "true");

  // Above the composer, not over the thread or in a floating panel, and the
  // composer stays on screen: on a short window the editor scrolls inside the
  // card rather than pushing the composer below the fold.
  const composer = page.getByRole("textbox", { name: /message/i }).last();
  const [card, box] = await Promise.all([pinned.boundingBox(), composer.boundingBox()]);
  expect(card && box && card.y + card.height <= box.y + 1).toBe(true);
  const viewport = page.viewportSize();
  expect(box && viewport && box.y + box.height <= viewport.height).toBe(true);

  // Collapsing keeps it pinned, and takes ?summary= off the address.
  await pinned.getByRole("button", { name: "Hide" }).click();
  await expect(pinned.getByRole("button", { name: "Review & Send" })).toBeVisible();
  await expect(page).not.toHaveURL(/summary=/);
});

/* ── PR-4: two real devices, the network dropping, a double tap, a late app ── */

type Comms = Awaited<ReturnType<typeof fakeComms>>;

/**
 * The signalling server between two pages: what one page's socket emits, the
 * other page's socket receives, in the relay's wire shape (`call_id`). Every
 * other part of both pages is the real app.
 */
function relayTo(target: () => Comms | null) {
  return (event: string, payload: unknown) => {
    const p = (payload || {}) as { callId?: string; sdp?: string; candidate?: unknown };
    const to = target();
    if (!to || !p.callId) return;
    if (event === "call:offer" || event === "call:answer") to.tell(event, { call_id: p.callId, sdp: p.sdp });
    else if (event === "call:ice") to.tell("call:ice", { call_id: p.callId, candidate: p.candidate ?? null });
    else if (event === "call:ready") to.tell("call:ready", { call_id: p.callId });
  };
}

/** Sign a page in as the partner (u-9): the callee's own device. */
async function signInAsPartner(page: Page) {
  const partner = { user_id: PARTNER.user_id, email: "aicha@smartls.test", display_name: PARTNER.name, full_name: PARTNER.name, role: "ADMIN", avatar_url: null };
  await page.route("**/api/tenant/auth/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    const body = path.endsWith("/refresh") ? { access_token: "at", refresh_token: "rt", user: partner } : partner;
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
}

async function twoDevices(browser: import("@playwright/test").Browser) {
  const ctxA = await browser.newContext({ permissions: ["microphone", "notifications"] });
  const ctxB = await browser.newContext({ permissions: ["microphone", "notifications"] });
  const caller = await ctxA.newPage();
  const callee = await ctxB.newPage();
  let a: Comms | null = null;
  let b: Comms | null = null;
  await seedSession(caller);
  await fakeApi(caller);
  a = await fakeComms(caller, { onEmit: relayTo(() => b) });
  await seedSession(callee);
  await fakeApi(callee);
  await signInAsPartner(callee);
  b = await fakeComms(callee, { onEmit: relayTo(() => a) });
  return { ctxA, ctxB, caller, callee, a: a!, b: b!, close: async () => { await ctxA.close(); await ctxB.close(); } };
}

async function connectTwo(d: Awaited<ReturnType<typeof twoDevices>>) {
  await d.caller.goto("/comms?channel=ch-e2e-1");
  // A tab reads the ringing calls as soon as its call handlers exist. The
  // fake server answers that read with none, so a ring told any earlier is
  // lost: on a slow machine the callee was still starting when it rang.
  const listening = d.callee.waitForRequest((r) => new URL(r.url()).pathname.endsWith("/smartcomm/calls/ringing"));
  await d.callee.goto("/comms");
  await listening;
  await d.caller.getByRole("button", { name: "Start a voice call" }).first().click();
  await expect(d.caller.getByText("Calling…")).toBeVisible();
  await d.caller.getByRole("button", { name: "Open the Call" }).click();
  // The caller's offer (and its candidates) reach the callee while it rings.
  await d.a.next("call:offer");
  d.b.tell("call:ringing", { call_id: "call-e2e-1", group_id: CHANNEL.group_id, from: { user_id: "u-1", name: "Ops Lead" }, ring_timeout_s: 60 });
  const ring = d.callee.getByRole("alertdialog");
  await expect(ring).toBeVisible();
  await ring.getByRole("button", { name: "Answer" }).click();
  d.a.tell("call:accepted", { call_id: "call-e2e-1", by: { user_id: PARTNER.user_id } });
  await expect(d.caller.getByRole("timer")).toBeVisible({ timeout: 20_000 });
  await expect(d.callee.getByRole("timer")).toBeVisible({ timeout: 20_000 });
}

test("two devices: a call connects with the real app on both ends (E1–E3)", async ({ browser }) => {
  const d = await twoDevices(browser);
  try {
    await connectTwo(d);
    // The callee said it was listening, and nothing re-offered blindly.
    expect(await d.b.next("call:ready")).toEqual({ callId: "call-e2e-1" });
    await expect(d.caller.getByRole("button", { name: "Mute" })).toBeVisible();
    await expect(d.callee.getByRole("button", { name: "Mute" })).toBeVisible();

    await d.caller.getByRole("button", { name: "End Call" }).click();
    d.b.tell("call:ended", { call_id: "call-e2e-1", status: "ENDED", reason: "hangup" });
    await expect(d.caller.getByRole("dialog")).toHaveCount(0, { timeout: 10_000 });
    await expect(d.callee.getByRole("dialog")).toHaveCount(0, { timeout: 10_000 });
  } finally {
    await d.close();
  }
});

test("two devices: the callee's network drops for a few seconds and the call carries on", async ({ browser }) => {
  const d = await twoDevices(browser);
  try {
    await connectTwo(d);
    await d.ctxB.setOffline(true);
    await d.callee.waitForTimeout(3_000);
    await d.ctxB.setOffline(false);
    await d.callee.waitForTimeout(2_000);
    // Both still in the call, no failure line, and it ends the normal way.
    await expect(d.caller.getByRole("timer")).toBeVisible();
    await expect(d.callee.getByRole("timer")).toBeVisible();
    await expect(d.callee.getByText("Could not connect the call")).toHaveCount(0);
    await expect(d.callee.getByText("The call was lost: the connection ended")).toHaveCount(0);
    await expect(d.callee.getByText("Reconnecting…")).toHaveCount(0, { timeout: 25_000 });
    await d.callee.getByRole("button", { name: "End Call" }).click();
    await expect(d.callee.getByRole("dialog")).toHaveCount(0, { timeout: 10_000 });
    expect(d.b.sawHangup()).toBe(true);
  } finally {
    await d.close();
  }
});

test("a double tap on dial creates one call (E7)", async ({ page }) => {
  await seedSession(page);
  await fakeApi(page);
  const comms = await fakeComms(page);
  await page.goto("/comms?channel=ch-e2e-1");
  await page.getByRole("button", { name: "Start a voice call" }).first().dblclick();
  await expect(page.getByText("Calling…")).toBeVisible();
  await comms.next("call:offer");
  await page.waitForTimeout(500);
  expect(comms.dials()).toBe(1);
});

test("an app opened mid-ring shows the ring the socket never delivered (A13)", async ({ page }) => {
  await seedSession(page);
  await fakeApi(page);
  await fakeComms(page, {
    ringing: [{
      ...callRow("RINGING", { call_id: "call-e2e-9", caller_id: PARTNER.user_id, callee_id: "u-1" }),
      caller_name: PARTNER.name,
      ring_seconds_left: 45,
      recording_enabled: false,
      noise_suppression: false,
    }],
  });
  await page.goto("/comms");
  const ring = page.getByRole("alertdialog");
  await expect(ring).toBeVisible();
  await expect(ring.getByText(PARTNER.name, { exact: true })).toBeVisible();
});

test("a ring for the open conversation is the thread strip: one Answer button, no card (PR-6, O4)", async ({ page }) => {
  await seedSession(page);
  await fakeApi(page);
  const comms = await fakeComms(page);
  await page.goto("/comms?channel=ch-e2e-1");
  await expect(page.getByText(PARTNER.name).first()).toBeVisible();
  comms.tell("call:ringing", {
    call_id: "call-e2e-5", group_id: CHANNEL.group_id,
    from: { user_id: PARTNER.user_id, name: PARTNER.name }, ring_timeout_s: 60,
  });
  const strip = page.getByRole("region", { name: `Incoming call from ${PARTNER.name}` });
  await expect(strip).toBeVisible();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Answer", exact: true })).toHaveCount(1);
  await strip.getByRole("button", { name: "Decline" }).click();
  await expect(strip).toHaveCount(0);
  expect(comms.sawDecline()).toBe(true);
});

test("answered on another device: this device stops ringing and says so (E8)", async ({ page }) => {
  await seedSession(page);
  await fakeApi(page);
  const comms = await fakeComms(page);
  await page.goto("/comms?channel=ch-e2e-1");
  await expect(page.getByText(PARTNER.name).first()).toBeVisible();
  comms.tell("call:ringing", { call_id: "call-e2e-4", from: { user_id: PARTNER.user_id, name: PARTNER.name }, ring_timeout_s: 60 });
  await expect(page.getByRole("alertdialog")).toBeVisible();
  // The same person answered on their phone.
  comms.tell("call:accepted", { call_id: "call-e2e-4", by: { user_id: "u-1" } });
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(page.getByText("Answered on another device")).toBeVisible();
});

test("locking Praxis in the middle of a call: the talk goes on, the lock screen has the bar without a name, and End Call works by the call's own key", async ({ page }) => {
  await seedSession(page);
  await fakeApi(page);
  const comms = await fakeComms(page);
  await page.goto("/comms?channel=ch-e2e-1");
  await page.getByRole("button", { name: "Start a voice call" }).first().click();
  const offer = (await comms.next("call:offer")) as { callId: string; sdp: string };
  const answerSdp = await createCallee(page, offer.sdp);
  comms.tell("call:accepted", { call_id: "call-e2e-1", by: { user_id: PARTNER.user_id } });
  comms.tell("call:answer", { call_id: "call-e2e-1", sdp: answerSdp });
  const link = () => page.evaluate(() => (window as unknown as { __callee?: RTCPeerConnection }).__callee?.iceConnectionState || "new");
  await expect.poll(async () => { await pumpCandidates(page, comms); return link(); }, { timeout: 15_000 }).toBe("connected");

  await page.getByRole("button", { name: "Account" }).last().click();
  await page.getByText("Lock screen").first().click();
  const lock = page.locator("#praxis-lock-root");
  await expect(lock.getByRole("timer")).toBeVisible();
  await expect(lock.getByRole("button", { name: "Mute" })).toBeVisible();
  await expect(lock).not.toContainText(PARTNER.name);
  await expect(lock).not.toContainText("Aïcha");
  expect(await link()).toBe("connected");

  // "Not you?" asks first, because it ends the call.
  await lock.getByRole("button", { name: /Not you/ }).click();
  await lock.getByRole("button", { name: "Keep Talking" }).click();
  await expect(lock.getByRole("timer")).toBeVisible();

  await lock.getByRole("button", { name: "End Call" }).click();
  await expect(lock.getByText("The call has ended")).toBeVisible();
  await expect.poll(() => comms.byKey().find((a) => a.act === "POST /hangup")?.auth).toContain(CALL_KEY);
});

test("a call on another device: a row says so, with End Call, and it covers nothing", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  await seedSession(page);
  await fakeApi(page);
  const comms = await fakeComms(page, { elsewhere: true });
  await page.goto("/comms?channel=ch-e2e-1");
  const line = page.locator("[data-call-surface='elsewhere']");
  await expect(line).toContainText(`You are on a call with ${PARTNER.name}, but not on this screen`);
  // It lay on the message box and on every form's Save, and could not be closed.
  await page.getByRole("button", { name: "Add to message" }).click({ timeout: 5_000 });
  await page.keyboard.press("Escape");
  await page.getByRole("textbox", { name: "Write a message", exact: true }).click({ timeout: 5_000 });

  await line.getByRole("button", { name: "End Call" }).click();
  await expect(line).toHaveCount(0);
  await expect.poll(() => comms.sawHangup()).toBe(true);
});
