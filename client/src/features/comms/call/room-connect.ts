/**
 * Entering a room on the call server for group calls (LiveKit), and trying one
 * out for Test Calls (doc/SMART_COMMS_GROUP_CALLS_ENGINEERING_GUIDE.md §7.1).
 *
 * The library is fetched only when a room is entered: somebody who never joins
 * a group call never downloads it.
 *
 * `rtcConfig.iceServers` is ALWAYS given, empty for the direct way. Left out,
 * the library asks Twilio's and Google's servers for this person's address,
 * which Praxis promises never to do (doc/CALLS_DATA_PROCESSING.md).
 */
export type RoomPass = {
  /** Null: the call server is behind the address this page is on. */
  url: string | null;
  pass: string;
  /** Our own relay, for a network that lets neither UDP nor TCP 7881 out. */
  relay: RTCIceServer[];
};

/** How the sound travels: straight to the call server, or through our relay. */
export type RoomPath = "udp" | "tcp" | "relay";

export type RoomTrial = {
  /** The call server answered and took the pass. */
  reached: boolean;
  /** Sound could flow. */
  entered: boolean;
  path: RoomPath | null;
  enterMs: number | null;
  rttMs: number | null;
  lossPct: number | null;
  error: string | null;
};

/** The library adds `/rtc` to it by itself; nginx passes `/sfu/rtc` on. */
export function callServerUrl(url: string | null, at: { protocol: string; host: string } = window.location): string {
  return url || `${at.protocol === "https:" ? "wss:" : "ws:"}//${at.host}/sfu`;
}

/** Direct, or through our relay alone. Never the library's own default. */
export function roomRtcConfig(relay: RTCIceServer[] | null): RTCConfiguration {
  return relay ? { iceServers: relay, iceTransportPolicy: "relay" } : { iceServers: [] };
}

/** What a sending track's own statistics say about the line under it. */
export function readRoomLine(report: Iterable<Record<string, unknown>>): Pick<RoomTrial, "path" | "rttMs" | "lossPct"> {
  const all = [...report];
  // The way in use is the one the transport names. Its state is no sign: a
  // browser that is just checking it again calls it "in-progress".
  const inUse = all.find((s) => s.type === "transport" && s.selectedCandidatePairId)?.selectedCandidatePairId;
  const pair = all.find((s) => s.type === "candidate-pair" && inUse && s.id === inUse)
    ?? all.find((s) => s.type === "candidate-pair" && s.state === "succeeded" && s.nominated !== false);
  const local = pair && all.find((s) => s.type === "local-candidate" && s.id === pair.localCandidateId);
  const heard = all.find((s) => s.type === "remote-inbound-rtp");
  const path: RoomPath | null = !local ? null
    : local.candidateType === "relay" ? "relay"
      : local.protocol === "tcp" ? "tcp" : "udp";
  return {
    path,
    rttMs: pair && typeof pair.currentRoundTripTime === "number" ? pair.currentRoundTripTime * 1000 : null,
    lossPct: heard && typeof heard.fractionLost === "number" ? heard.fractionLost * 100 : null,
  };
}

/**
 * Enter the room alone, send a tone for `soundMs`, say how it went, and leave.
 * Nobody else can be in it: the room was made for this one test.
 */
export async function tryRoom(room: RoomPass, { throughRelay, enterMs, soundMs }: {
  throughRelay: boolean; enterMs: number; soundMs: number;
}): Promise<RoomTrial> {
  const { Room, RoomEvent, Track } = await import("livekit-client");
  const live = new Room({ disconnectOnPageLeave: false });
  const out: RoomTrial = { reached: false, entered: false, path: null, enterMs: null, rttMs: null, lossPct: null, error: null };
  live.on(RoomEvent.SignalConnected, () => { out.reached = true; });
  const sound = new AudioContext();
  try {
    const tone = sound.createOscillator();
    const into = sound.createMediaStreamDestination();
    tone.connect(into);
    tone.start();
    const t0 = performance.now();
    await live.connect(callServerUrl(room.url), room.pass, {
      rtcConfig: roomRtcConfig(throughRelay ? room.relay : null),
      maxRetries: 0, websocketTimeout: enterMs, peerConnectionTimeout: enterMs,
    });
    const sent = await live.localParticipant.publishTrack(into.stream.getAudioTracks()[0], { source: Track.Source.Microphone });
    out.reached = true;
    out.entered = true;
    out.enterMs = performance.now() - t0;
    await new Promise((r) => setTimeout(r, soundMs));
    const stats = await sent.track?.getRTCStatsReport();
    const rows: Record<string, unknown>[] = [];
    stats?.forEach((s) => rows.push(s as Record<string, unknown>));
    return { ...out, ...readRoomLine(rows) };
  } catch (err) {
    return { ...out, entered: false, error: String((err as Error)?.message || err).slice(0, 160) };
  } finally {
    await live.disconnect();
    void sound.close();
  }
}
