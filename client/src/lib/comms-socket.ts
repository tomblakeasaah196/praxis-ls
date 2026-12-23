/**
 * Smart Comms real-time client (MOD-64). A thin wrapper around a single shared
 * socket.io connection, authenticated with the same access token + env as the
 * REST client (see lib/api-client). The server resolves the tenant from the
 * connection Host and re-checks channel membership on every join, so this layer
 * only has to connect, join the open channel, and surface events.
 *
 * Usage (in the channel thread component):
 *
 *   const { onEvent, setTyping } = useCommsChannel(channelId, {
 *     "comms:message":         ({ message }) => appendMessage(message),
 *     "comms:message_edited":  ({ message }) => replaceMessage(message),
 *     "comms:message_deleted": ({ message_id }) => markDeleted(message_id),
 *     "comms:reaction":        ({ message_id, reactions }) => setReactions(message_id, reactions),
 *     "comms:read":            ({ user_id }) => markPresenceRead(user_id),
 *     "channel:typing":        ({ user_id }) => showTyping(user_id),
 *   });
 *
 * In production (single-origin) the socket connects to the same host as the app,
 * so the tenant resolves automatically. In dev, pass `host`/`url` overrides.
 */
import * as React from "react";
import { io, type Socket } from "socket.io-client";
import { tokenStore } from "./token-store";
import { tryRefresh } from "./api-client";
import { reportClientError } from "./error-reporting";
import { REAL_OUTAGE_MS, lastAnsweredAt } from "./connection";

let socket: Socket | null = null;
let authRetries = 0;
let authRetryTimer: ReturnType<typeof setTimeout> | undefined;

/**
 * THE SECOND WAY IN (faults b871b40a and 40de9b7f, owner's decision 23/12/2026).
 *
 * The connection was websocket-only. A network that never answers a websocket
 * (some offices, hotels, antivirus and mobile operators) while ordinary
 * requests get through left that person without live chat, calls and alerts for
 * as long as they stayed on it, retrying the one way that could not work.
 * After two failures in a row, in view or not (a hidden tab must still ring),
 * socket.io connects over ordinary requests and moves up to a websocket by
 * itself where one works.
 *
 * Kept for the life of the page, and for the socket made after a sign-in: the
 * network that needed it is still the network. Every socket is on one server
 * at a time (the second is nginx's `backup`), which this way in needs.
 */
const FAILURES_BEFORE_SECOND_WAY = 2;
const FIRST_WAY = ["websocket"];
const BOTH_WAYS = ["polling", "websocket"];
let transportFailures = 0;
let secondWay = false;

/** Handshake refusals that a fresh access token cures (src/realtime/index.js). */
const AUTH_ERRORS = new Set(["INVALID_TOKEN", "AUTH_REQUIRED"]);

/**
 * Connect failures that were not about the token, in a row.
 *
 * THE BLIND SPOT (audit 08/12/2026). The socket was websocket-only, and a
 * non-auth connect error was ignored: socket.io retries by itself, chat falls
 * back to polling, and a proxy that refuses the upgrade (or a server that
 * rejects the handshake) left live notifications, rings and typing dead for
 * everyone with nothing anywhere saying so. Reported ONCE per page after a few
 * failures in a row on a device that says it is online, with socket.io's real
 * reason, so a wifi blip during a reconnect is not a fault.
 */
const SOCKET_FAILURES_BEFORE_REPORT = 3;
let socketFailures = 0;
let socketReported = false;
/** When the current run of failures began; reset when the socket connects. */
let failingSince: number | null = null;
/** When the last failure of the current run happened. */
let lastFailureAt: number | null = null;
/** The current run includes a failure of the second way in as well. */
let bothWaysFailed = false;

/**
 * The longest a page that is RUNNING can go between two failed attempts:
 * socket.io's connect timeout (20 s) plus its longest retry delay (5 s, up to
 * half again with its jitter), with room to spare. A longer gap means the page
 * was not running in between: a phone with its screen off, a frozen tab, a
 * laptop asleep.
 *
 * Fault 40de9b7f came back twice with only 3 attempts in the report. Retries
 * are 1 to 5 s apart, so 3 attempts span 30 s only when the device slept
 * between them, and the outage clock (REAL_OUTAGE_MS) was counting the sleep.
 * A gap like that starts a new run instead: time asleep is not an outage.
 */
const AWAKE_GAP_MS = 45_000;

/** Forget the current run: the next failure starts a new one. */
function restartRun(): void {
  socketFailures = 0;
  failingSince = null;
  lastFailureAt = null;
  bothWaysFailed = false;
}

/** socket.io will retry by itself: have it use both ways once one has failed twice. */
function noteTransportFailure(s: Socket): void {
  if (secondWay || !s.active) return;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return;
  transportFailures += 1;
  if (transportFailures < FAILURES_BEFORE_SECOND_WAY) return;
  secondWay = true;
  // Read again by socket.io at every attempt.
  s.io.opts.transports = BOTH_WAYS;
}

function noteConnectError(err: Error & { description?: unknown; type?: string; data?: unknown }): void {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return;
  // What fails while nobody is looking is not what the person saw, and a hidden
  // page's timers and network are the browser's to slow or stop.
  if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
  const now = Date.now();
  if (lastFailureAt !== null && now - lastFailureAt > AWAKE_GAP_MS) restartRun();
  lastFailureAt = now;
  socketFailures += 1;
  if (failingSince === null) failingSince = now;
  if (secondWay) bothWaysFailed = true;
  if (socketReported || socketFailures < SOCKET_FAILURES_BEFORE_REPORT) return;
  // Three quick failures are what an update going live looks like: the server
  // restarts and socket.io's retries land on it while it is down (fault
  // b871b40a, 10/12/2026). Only a run that lasts as long as a real outage is
  // reported (owner's decision, see REAL_OUTAGE_MS); a shorter one is noted
  // in the console and ends when the socket connects.
  //
  // And only when it is ours (owner's decision, 23/12/2026). The clock alone
  // did not hold: an attempt nobody answers takes 20 s to give up, so three of
  // them always passed 30 s, whoever's network it was. Now the server must have
  // answered this same page's ordinary requests once the live connection had
  // been failing for that long, and the second way in must have failed too.
  // When nothing at all gets through, connection.ts tells that story, once.
  const answered = lastAnsweredAt();
  if (!bothWaysFailed || answered === null || answered - failingSince < REAL_OUTAGE_MS) {
    console.info(`[comms-socket] live connection retrying (${socketFailures} attempts so far)`);
    return;
  }
  socketReported = true;
  const description =
    typeof err.description === "object" && err.description
      ? String((err.description as { message?: string }).message ?? "")
      : String(err.description ?? "");
  reportClientError({
    kind: "socket",
    name: "SocketConnectError",
    message: `Live connection could not connect: ${err?.message || "unknown"}`,
    severity: "warning",
    fatal: false,
    detail: {
      attempts: socketFailures,
      failing_ms: now - failingSince,
      ways: BOTH_WAYS.join(", "),
      type: err?.type ?? null,
      description: description.slice(0, 200) || null,
    },
  });
}
/**
 * Coming back into view starts a new run as well. A phone hides the page
 * before it sleeps and shows it when it wakes, so this catches the sleep even
 * when the gap rule above cannot tell (a sleep shorter than AWAKE_GAP_MS).
 * What happened while nobody was looking is not what the person saw.
 */
if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") restartRun();
  });
}

/** 2 s, 4 s, 8 s … capped at a minute: a server that keeps refusing is not
 *  hammered, and one that was only mid-deploy is back within seconds. */
const retryDelay = (n: number) => Math.min(60_000, 2_000 * 2 ** Math.min(n, 5));

/**
 * Lazily create (or reuse) the shared authenticated socket.
 *
 * ── THE TOKEN IS READ AT EVERY CONNECT, NOT ONCE ────────────────────────────
 *
 * `auth` used to be an object built when the socket was created, so it held
 * the access token of that moment for the life of the tab. Access tokens live
 * fifteen minutes. The first reconnect after that (every deploy restarts the
 * server; every laptop lid and wifi blip drops the socket) presented a dead
 * token, the server refused the handshake, and socket.io does not retry a
 * refusal: the live channel went silent until the page was reloaded. Every
 * notification, approval and ring then waited for the 60-second badge poll,
 * which pauses on a hidden tab (meeting 03/12/2026, B-07 and B-11: the CEO's
 * notifications did not pop up, and a leave request did not reach HR at once).
 *
 * Now `auth` is a callback socket.io calls on every attempt, so it always
 * sends the current token; and a refusal that a fresh token cures refreshes
 * the session and reconnects.
 */
export function getCommsSocket(opts?: { url?: string; host?: string }): Socket {
  if (socket && socket.connected) return socket;
  if (!socket) {
    const host = opts?.host || window.location.hostname;
    const s = io(opts?.url || "/", {
      autoConnect: true,
      transports: secondWay ? BOTH_WAYS : FIRST_WAY,
      auth: (cb) => cb({ token: tokenStore.getAccess(), env: tokenStore.getEnv(), host }),
    });
    s.on("connect", () => {
      authRetries = 0;
      transportFailures = 0;
      restartRun();
    });
    s.on("connect_error", (err: Error) => {
      if (!AUTH_ERRORS.has(err?.message)) {
        // In this order: this failure was still the old way's.
        noteConnectError(err);
        noteTransportFailure(s);
      }
      // Network trouble: socket.io keeps retrying on its own (`s.active`).
      if (s.active || !AUTH_ERRORS.has(err?.message)) return;
      if (tokenStore.isLocked() || !tokenStore.getRefresh()) return;
      clearTimeout(authRetryTimer);
      authRetryTimer = setTimeout(() => {
        void tryRefresh().then((ok) => {
          if (socket === s && !s.connected && (ok || tokenStore.getAccess())) s.connect();
        });
      }, retryDelay(authRetries++));
    });
    socket = s;
  }
  return socket;
}

export function disconnectCommsSocket() {
  clearTimeout(authRetryTimer);
  authRetries = 0;
  restartRun();
  if (socket) {
    socket.disconnect();
    socket = null;
  }
}

type Handlers = Record<string, (payload: any) => void>;

/**
 * Subscribe to a channel's live events for the lifetime of the mounted
 * component. Joins on mount / channel change, leaves on cleanup, and returns a
 * `setTyping()` to broadcast the ephemeral typing indicator.
 */
export function useCommsChannel(
  channelId: string | null | undefined,
  handlers: Handlers,
) {
  const handlersRef = React.useRef(handlers);
  handlersRef.current = handlers;

  React.useEffect(() => {
    if (!channelId) return;
    const s = getCommsSocket();

    // Bind every handler through a stable wrapper so re-renders don't re-bind.
    const bound: Handlers = {};
    for (const event of Object.keys(handlersRef.current)) {
      bound[event] = (payload: unknown) =>
        handlersRef.current[event]?.(payload);
      s.on(event, bound[event]);
    }

    const join = () => s.emit("channel:join", channelId);
    if (s.connected) join();
    s.on("connect", join);

    return () => {
      s.emit("channel:leave", channelId);
      s.off("connect", join);
      for (const event of Object.keys(bound)) s.off(event, bound[event]);
    };
  }, [channelId]);

  const setTyping = React.useCallback(() => {
    if (channelId) getCommsSocket().emit("channel:typing", channelId);
  }, [channelId]);

  return { setTyping };
}
