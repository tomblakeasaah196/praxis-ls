/**
 * Comms live bootstrap (Smart Comms PR-1, guide §4.11).
 *
 * Mounted once inside the authenticated shell, this is the app's HALF of the
 * comms socket's contract:
 *
 *   - the socket connects at APP BOOT, not when chat is opened — presence and
 *     ringing have to work from any screen (and the "online" dot has to be
 *     true from the moment the app opens, which is what the beat says),
 *   - it emits the `comms:seen` beat on first connect, return-from-background
 *     and navigation — throttled to one per 60 s, per the locked decision:
 *     open + return + navigate, and never more,
 *   - it renders the call surfaces (ring, overlay) which live HERE, outside
 *     any feature screen, because a call can be ringing while the user is in
 *     /finance or /wms,
 *   - it says when this person is on a call that this device does not hold,
 *     with End Call (field note FN-5),
 *   - it turns terminal call events into toasts (the honest end-of-call line,
 *     including "missed" and "no answer" — a call that ended is said to have
 *     ended, in the language the user reads in).
 *
 * The socket itself is the shared singleton (lib/comms-socket): this component
 * only connects, subscribes, and unmounts cleanly on logout.
 */
import * as React from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { tr, tv } from "@/lib/i18n";
import { useAuth } from "@/app/auth/auth-context";
import { useToast } from "@/components/ui/toast";
import { getCommsSocket, disconnectCommsSocket } from "@/lib/comms-socket";
import { unlockAudio, playNotifSound, isAudioBlocked } from "@/lib/notif-sound";
import {
  useCall, answer, chooseRecording, decline, hangup, setMuted, setNoise, wireCallSocket, myUserId,
  clearSummaryNotice, initCallDeepLink, redial, dismissRedial, resumeAudio, endCallAndSettle,
  clearTranscriptionIssue, setAudioRoute, setAudioOutput, clearNotice, clearOtherEnded,
} from "./call/call-session";
import { transcriptionReasonSentence, callWasLost } from "./call/call-labels";
import { dialErrorToast, endedToast, otherEndedToast } from "./call/call-toasts";
import { parseSummaryLink } from "./call/ring-surface";
import { CallOverlay } from "./call/call-overlay";
import { DockedCall } from "./call/docked-call";
import { refreshCallCapabilities, resetCallCapabilities, useCallScreen } from "./call/call-capabilities";
import { useCallPeer } from "./call/call-peer";
import { useCallVoices } from "./call/call-voice";
import { IncomingRing } from "./call/incoming-ring";
import { CallElsewhereLine } from "./call/call-elsewhere-line";
import { CallRingPrompt } from "./call/call-ring-prompt";
import { useAddSomeone } from "./call/add-someone";
import { GroupCallSurfaces, GroupCards } from "./call/group-call-surfaces";
import { groupIsHere } from "./call/group-here";
import { ringTitle, useGroupNews } from "./call/group-news";
import { groupCallNow, leaveGroup, useGroupPart } from "./call/group-session";
import { GroupStartDialog } from "./call/group-start";
import { usePageIsShown } from "./call/group-show";
import { pairShow, usePairShow } from "./call/pair-show";
import { SharedLine } from "./call/pair-show-here";
import { useSharedOnCall } from "./call/pair-show-on-call";
import { startRingingTitle, stopRingingTitle } from "./call/ring-title";
import { setOnline, useOnline, replaceOnline, lastSeenText } from "./presence";
import { Button } from "@/components/ui/button";
import { XIcon } from "@/components/ui/icons";
import { TopLayer } from "@/components/ui/top-layer";
import { useCallView, setCallView, useStripOnScreen } from "./call/call-view";
import { CommsDrawer } from "./drawer/comms-drawer";

/** 60 s client-side throttle for the seen beat — the server upserts either
 *  way, so the throttle is about honesty (and load), not correctness. */
const SEEN_BEAT_MS = 60_000;

export function CommsLive() {
  const { status, user } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  // Read through a ref: the socket effect below must not re-run (and reconnect)
  // every time navigation hands out a new `navigate`.
  const navigateRef = React.useRef(navigate);
  navigateRef.current = navigate;
  const toast = useToast();
  const call = useCall();
  const lastBeat = React.useRef(0);
  const beatRef = React.useRef<() => void>(() => {});
  const toastedCall = React.useRef<string | null>(null);
  const toastedError = React.useRef<string | null>(null);
  const authed = status === "authed" && !!user;
  // The peer's device: for the honest-offline sentence on the outgoing overlay
  // (§4.8's iOS closed-app case). `myUserId()` tells us which side we are.
  const peerId = call.call
    ? myUserId() === call.call.caller_id
      ? call.call.callee_id
      : call.call.caller_id
    : null;
  const peerOnline = useOnline(peerId);
  // PR-6 (O4): the call's own conversation, while it is on screen, shows the
  // ring banner / live strip itself (thread-call-strip.tsx).
  // Not in a page that the other one looks at: nothing of the call is in it.
  const pageShown = usePageIsShown(pairShow);
  const inThread = useStripOnScreen(call.call?.group_id) && !pageShown;
  // Full call screen, docked bar, or — in the call's own conversation — the
  // thread strip alone (call-view.ts). A new call starts at "auto".
  const view = useCallView();
  const noCall = call.phase === "idle" || call.phase === "ended";
  const noGroup = useGroupPart((s) => s.phase === "idle" || s.phase === "ended");
  React.useEffect(() => {
    if (noCall && noGroup) setCallView("auto");
  }, [noCall, noGroup]);
  // Once this device is in a group, the call of two it grew from (or that it is
  // leaving) shows nothing more: it only closes.
  const grouped = useGroupPart(groupIsHere);
  const livePhase = !grouped && (call.phase === "dialing" || call.phase === "outgoing" || call.phase === "connecting" || call.phase === "in_call")
    ? call.phase : null;
  const showFull = view === "full" || (view === "auto" && !inThread);
  const design = useCallScreen();
  // The two people on it. Their photo is the one the dialling screen had until
  // the person card answers; a ring has only the card.
  const peer = useCallPeer(peerId, call.call?.call_id ?? null);
  const photo = peer?.photo ?? call.peerPhoto;
  const me = { name: user?.display_name || user?.email || tr("You"), photo: user?.avatar_url };
  const awayLine = peerOnline || !peer || peer.presenceHidden
    ? ""
    : lastSeenText(peer.lastSeenAt) || tr("Not online right now");
  const voices = useCallVoices(livePhase === "in_call" && showFull);
  const { onAdd, adding } = useAddSomeone(call);
  const shared = useSharedOnCall(call);
  usePairShow();
  useGroupNews();

  /* ── Socket boot: connect, wire presence + calls, start the beat ─────── */
  React.useEffect(() => {
    if (!authed) return;
    const s = getCommsSocket();
    wireCallSocket();
    // A ring push lands as `/comms?ring=<id>&act=…`; the session decides
    // whether it can still be answered. `/comms?call=<id>` is the OLD summary
    // notification link, still in people's shades: it opens the call's page
    // and is never treated as a ring (audit A6).
    const legacySummary = parseSummaryLink(window.location.search);
    if (legacySummary) navigateRef.current(`/comms/calls/${legacySummary}`, { replace: true });
    else initCallDeepLink(window.location.search);

    const onPresence = (p: { user_id: string; online: boolean }) => {
      setOnline(p.user_id, p.online);
    };
    s.on("comms:presence", onPresence);
    // The server's snapshot on every (re)connect seeds the dots (audit E12);
    // a disconnect clears them, since nothing keeps them true meanwhile.
    const onSnapshot = (p: { users?: Record<string, boolean> }) => replaceOnline(p?.users ?? {});
    const onDrop = () => replaceOnline({});
    s.on("comms:presence_snapshot", onSnapshot);
    s.on("disconnect", onDrop);

    const beat = () => {
      const now = Date.now();
      if (now - lastBeat.current < SEEN_BEAT_MS) return;
      lastBeat.current = now;
      s.emit("comms:seen", {});
    };
    beatRef.current = beat;

    const onConnect = () => {
      beat();
      // An app left open for days learns here, and when it is looked at
      // again, what changed: whether calls are on, the company's call screen.
      refreshCallCapabilities();
    };
    s.on("connect", onConnect);
    if (s.connected) onConnect();

    const onVis = () => {
      if (document.visibilityState !== "visible") return;
      beat();
      refreshCallCapabilities();
    };
    document.addEventListener("visibilitychange", onVis);

    // The service worker's `praxis:navigate` (an expired ring's conversation,
    // a cancelled call) is handled by the ONE app-wide listener in the shell
    // now (lib/open-in-app.ts useWorkerNavigation) — through the router, not a
    // reload that would drop a call, exactly as it was here.

    return () => {
      s.off("comms:presence", onPresence);
      s.off("comms:presence_snapshot", onSnapshot);
      s.off("disconnect", onDrop);
      s.off("connect", onConnect);
      document.removeEventListener("visibilitychange", onVis);
      beatRef.current = () => {};
      // Logout: the socket is authenticated as THIS user, and the next user
      // on this browser (shift change) must not inherit the old user's ring.
      disconnectCommsSocket();
      resetCallCapabilities();
    };
  }, [authed]);

  /* ── Navigation beat (the third of the three: open, return, navigate) ─── */
  React.useEffect(() => {
    if (authed) beatRef.current();
  }, [location.pathname, authed]);

  /* ── Ringtone while an incoming call rings ────────────────────────────
         The NOTIFICATION tier moved into the session's ring handler (PR-3,
         §4.6) because it has to be announced to the server: the ack carries
         which channel actually landed, and a notification raised here — after
         the ack was already sent — would make the log claim `socket` for a
         ring the person only ever saw in the shade. The tone stays, because it
         is local to this tab and needs no server round trip. */
  const [ringSoundBlocked, setRingSoundBlocked] = React.useState(false);
  const groupRing = useGroupPart((s) => (s.phase === "incoming" && s.ring ? ringTitle(s.ring.from.name, s.ring.channel_name ?? null) : null));
  const rings = call.phase === "incoming"
    ? call.peerName ? tv("📞 {{name}} is calling", { name: call.peerName }) : tr("📞 Incoming call")
    : groupRing;
  const enableSound = () => {
    unlockAudio();
    setRingSoundBlocked(false);
  };
  React.useEffect(() => {
    // Not on a locked screen: the title would say who is calling.
    if (!rings || !authed) return;
    unlockAudio();
    // The telephone ring, not the notification blip (FN-2): this tab is alive
    // even when hidden, and an alive tab may play audio — that is what makes a
    // backgrounded app ring like a phone. A CLOSED page cannot play anything;
    // that is the platform's ceiling and the notification tier's job.
    playNotifSound("ring");
    setRingSoundBlocked(isAudioBlocked());
    const t = setInterval(() => {
      playNotifSound("ring");
      setRingSoundBlocked(isAudioBlocked());
    }, 2500);
    // The tab title says who is calling, for a ringing tab among many.
    startRingingTitle(rings);
    return () => {
      clearInterval(t);
      stopRingingTitle();
    };
  }, [rings, authed]);

  /* ── The call never outlives the app (point 3 of 29/12/2026) ─────────────
         This component is in every signed-in screen, and stays while the
         screen is locked. It goes when nobody is signed in any more, here or
         in another tab, or when a page a stranger reads takes its place.
         Neither has a call screen, so the call ends, by its own key. */
  React.useEffect(() => () => {
    void leaveGroup();
    void endCallAndSettle();
  }, []);

  /* ── Terminal toasts: the honest end-of-call line ────────────────────── */
  React.useEffect(() => {
    if (call.phase !== "ended" || !call.call) return;
    if (toastedCall.current === call.call.call_id) return;
    toastedCall.current = call.call.call_id;
    // It goes on as a group without this device: the card with Join Again says so.
    if (call.endedReason === "became_group" && groupCallNow().cut) return;
    const iWasCaller = myUserId() === call.call.caller_id;
    const line = endedToast(call.endedReason, iWasCaller, call.peerName || "", { lost: callWasLost(call.call) });
    if (line.tone === "error") toast.error(line.text);
    else toast.info(line.text);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [call.phase, call.call?.call_id]);

  /* ── Two calls: the end of the one that is not on screen any more, and
         what a hold or a switch could not do (point 19) ─────────────────── */
  React.useEffect(() => {
    if (!call.otherEnded) return;
    toast.info(otherEndedToast(call.otherEnded.reason, call.otherEnded.name).text);
    clearOtherEnded();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [call.otherEnded]);
  React.useEffect(() => {
    if (!call.notice) return;
    toast.error(call.notice);
    clearNotice();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [call.notice]);

  /* ── A summary gained an update: say where it is ──────────────────────
         Only the update: a first draft also arrives as a notification, whose
         toast already honours the user's interrupt preference, and a second
         toast here would ignore it. An update has no notification of its own. */
  React.useEffect(() => {
    const n = call.summaryNotice;
    if (!n) return;
    if (n.status === "UPDATE_AVAILABLE") {
      toast.info(tr("An updated call summary is available. Open Comms › Calls to post it."));
    }
    clearSummaryNotice();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [call.summaryNotice]);

  /* ── A call's transcript is incomplete (audit N4: set, never shown) ──── */
  React.useEffect(() => {
    const issue = call.transcriptionIssue;
    if (!issue) return;
    const line = transcriptionReasonSentence(issue.reason);
    if (line) toast.info(line);
    clearTranscriptionIssue();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [call.transcriptionIssue]);

  /* ── Dial failures the user should hear (busy, no mic, …) ────────────── */
  React.useEffect(() => {
    const next = dialErrorToast(toastedError.current, call.phase, call.lastError);
    toastedError.current = next.remember;
    if (next.show && call.lastError) toast.error(call.lastError);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [call.phase, call.lastError]);

  if (!authed) return null;

  return (
    <>
      {/* The Chat and Mail drawer (COMMS-02): in the shell, like the call
          surfaces, so it stays open across every page change. */}
      <CommsDrawer />
      {/* From here on, nothing that others may see while this page is shown in a call. */}
      <TopLayer rank={2}>
      {call.phase === "incoming" && !inThread && (
        <IncomingRing
          design={design}
          name={call.peerName}
          photo={photo}
          me={me}
          recordingEnabled={call.recordingEnabled}
          onAccept={() => void answer()}
          onDecline={() => void decline()}
          problem={call.answerError}
          soundBlocked={ringSoundBlocked}
          onEnableSound={enableSound}
        />
      )}
      {livePhase && view === "bar" && !inThread && (
        <DockedCall
          design={design}
          name={call.peerName}
          photo={photo}
          phase={livePhase}
          elapsedS={call.elapsedS}
          muted={call.muted}
          peerMuted={call.peerMuted}
          hold={call.hold}
          micNeedsTap={call.micNeedsTap}
          peerBusy={call.peerBusy}
          recovering={call.recovering}
          recordingEnabled={call.recordingEnabled}
          recordingStarted={call.recordingStarted}
          onMute={() => setMuted(!call.muted)}
          onHangup={() => void hangup()}
          onExpand={() => setCallView("full")}
          onOpenConversation={call.call ? () => navigateRef.current(`/comms?channel=${call.call?.group_id}`) : undefined}
          shared={<SharedLine />}
        />
      )}
      {livePhase && showFull && (
        <CallOverlay
          design={design}
          name={call.peerName}
          photo={photo}
          me={me}
          voices={voices}
          phase={livePhase}
          onMinimise={() => setCallView("bar")}
          audioBlocked={call.audioBlocked}
          onTapToHear={() => void resumeAudio()}
          elapsedS={call.elapsedS}
          warning={call.warning}
          muted={call.muted}
          peerMuted={call.peerMuted}
          hold={call.hold}
          micNeedsTap={call.micNeedsTap}
          peerBusy={call.peerBusy}
          audio={call.audio}
          onAudioRoute={(route) => void setAudioRoute(route)}
          onAudioOutput={(deviceId) => void setAudioOutput(deviceId)}
          recordingEnabled={call.recordingEnabled}
          recordingStarted={call.recordingStarted}
          recordingChoice={call.recordingChoice}
          recordingBusy={call.recordingBusy}
          recordingProblem={call.recordingProblem}
          onChooseRecording={(on) => void chooseRecording(on)}
          recordingLost={call.recordingLost}
          quality={call.quality}
          recovering={call.recovering}
          noise={call.noise}
          awayLine={awayLine}
          onHangup={() => void hangup()}
          onMute={() => setMuted(!call.muted)}
          onToggleNoise={(on) => void setNoise(on)}
          onAdd={onAdd}
          adding={adding}
          {...shared}
        />
      )}
      {/* A group call: its ring, its screen or its bar. Two rings are never on
          the screen together; the server calls nobody who is being called. */}
      {call.phase !== "incoming" && (
        <GroupCallSurfaces
          design={design}
          me={me}
          soundBlocked={ringSoundBlocked}
          onEnableSound={enableSound}
          onOpenConversation={(groupId) => navigateRef.current(`/comms?channel=${groupId}`)}
        />
      )}
      <GroupStartDialog />
      {/* A call of mine that this device does not hold. Its row is in the shell;
          here only while this device's own call screen covers that row. */}
      <CallElsewhereLine floating />
      <CallRingPrompt callsAvailable={call.callsAvailable} />
      {/* §4.6's expired-push path: the call is over, so there is no ring to
          show — but there IS a person who just tapped "Answer", and a one-tap
          way to call back is the honest ending. It sits above the toasts and
          below the call surfaces, and it says the call ended rather than
          showing a screen for a call that cannot happen. */}
      {!call.redial && <GroupCards />}
      {call.redial && (
        <div
          role="status"
          className="fixed bottom-4 left-1/2 z-[65] flex w-[92vw] max-w-md -translate-x-1/2 items-center gap-3 rounded-lg border border-border bg-card p-3 shadow-[var(--shadow-l)] motion-safe:animate-fade-in"
        >
          <p className="min-w-0 flex-1 text-sm text-foreground">
            {tr("That call has already ended")}
          </p>
          <Button variant="outline" size="sm" className="shrink-0" onClick={() => void redial()} icon={null}>
            {tr("Call Again")}
          </Button>
          <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0" onClick={dismissRedial} aria-label={tr("Dismiss")} icon={null}>
            <XIcon width={14} height={14} />
          </Button>
        </div>
      )}
      </TopLayer>
    </>
  );
}
