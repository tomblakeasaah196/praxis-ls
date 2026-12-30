/**
 * Group calls: how a room is entered. The one that matters most is a promise:
 * the library, left to itself, asks Twilio's and Google's servers for a
 * person's address. We always give it our own list, empty or our relay.
 */
import { describe, it, expect } from "vitest";
import { callServerUrl, readRoomLine, roomRtcConfig } from "./room-connect";

describe("the way to the call server", () => {
  it("is the address of the page by default, over a secure line", () => {
    expect(callServerUrl(null, { protocol: "https:", host: "one.example.com" })).toBe("wss://one.example.com/sfu");
    expect(callServerUrl(null, { protocol: "http:", host: "localhost:5173" })).toBe("ws://localhost:5173/sfu");
    expect(callServerUrl("wss://calls.example.com")).toBe("wss://calls.example.com");
  });

  it("never leaves the list of servers to the library", () => {
    expect(roomRtcConfig(null)).toEqual({ iceServers: [] });
    const relay = [{ urls: ["turn:turn.example.com:3478"], username: "u", credential: "c" }];
    expect(roomRtcConfig(relay)).toEqual({ iceServers: relay, iceTransportPolicy: "relay" });
  });
});

describe("which way the sound went", () => {
  const report = (local: object) => [
    { type: "candidate-pair", state: "failed", localCandidateId: "x", currentRoundTripTime: 9 },
    { type: "candidate-pair", state: "succeeded", nominated: true, localCandidateId: "l", currentRoundTripTime: 0.12 },
    { type: "local-candidate", id: "l", ...local },
    { type: "remote-inbound-rtp", fractionLost: 0.02 },
  ];
  it.each([
    ["udp", { protocol: "udp", candidateType: "host" }],
    ["tcp", { protocol: "tcp", candidateType: "prflx" }],
    ["relay", { protocol: "udp", candidateType: "relay" }],
  ])("%s", (path, local) => {
    expect(readRoomLine(report(local))).toEqual({ path, rttMs: 120, lossPct: 2 });
  });
  it("is the pair the transport names, also while the browser checks it again", () => {
    const rows = [
      { type: "transport", selectedCandidatePairId: "p2" },
      { type: "candidate-pair", id: "p1", state: "succeeded", localCandidateId: "a", currentRoundTripTime: 0.9 },
      { type: "candidate-pair", id: "p2", state: "in-progress", nominated: true, localCandidateId: "l", currentRoundTripTime: 0.12 },
      { type: "local-candidate", id: "a", protocol: "tcp", candidateType: "host" },
      { type: "local-candidate", id: "l", protocol: "udp", candidateType: "host" },
    ];
    expect(readRoomLine(rows)).toEqual({ path: "udp", rttMs: 120, lossPct: null });
  });
  it("says nothing it does not know", () => {
    expect(readRoomLine([])).toEqual({ path: null, rttMs: null, lossPct: null });
  });
});
