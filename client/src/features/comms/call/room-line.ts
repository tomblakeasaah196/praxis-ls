/**
 * What a room's own numbers say about the lines under it (guide §3.11): whose
 * sound stopped, whether it is my own line that is gone, and how good mine is.
 * Pure: it is given reports of getStats() and times, and answers.
 */
import { StatsWindow, type Quality, type QualitySample } from "./call-engine";

type Row = Record<string, unknown>;
export type Report = { forEach: (fn: (row: unknown) => void) => void } | null | undefined;

export function rowsOf(report: Report): Row[] {
  const rows: Row[] = [];
  report?.forEach((row) => rows.push(row as Row));
  return rows;
}
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const sum = (rows: Row[], type: string, key: string): number | null =>
  rows.filter((r) => r.type === type).reduce<number | null>((all, r) => {
    const n = num(r[key]);
    return n === null ? all : (all ?? 0) + n;
  }, null);

/** Everything that came in over the connection under this track, asked for or
 *  not: sound, answers to our checks, words. It standing still is a line cut. */
export const bytesIn = (report: Report): number | null => sum(rowsOf(report), "transport", "bytesReceived");

/** How loud a track is right now, 0 to 1: what I say, or what I hear. */
export function levelOf(report: Report): number {
  const levels = rowsOf(report)
    .filter((r) => r.type === "media-source" || r.type === "inbound-rtp")
    .map((r) => num(r.audioLevel) ?? 0);
  return Math.max(0, ...levels);
}

/**
 * The way from me to the call server, in the shape the other call's numbers have
 * (`StatsWindow`): the server counts what of mine did not arrive.
 */
export function uplink(report: Report): Row[] {
  const rows = rowsOf(report);
  const sent = sum(rows, "outbound-rtp", "packetsSent");
  const said = rows.find((r) => r.type === "remote-inbound-rtp");
  const lost = num(said?.packetsLost);
  return [
    ...rows.filter((r) => r.type === "candidate-pair" || r.type === "transport"),
    ...(sent === null || lost === null ? [] : [{
      type: "inbound-rtp", kind: "audio", packetsLost: Math.max(0, lost), packetsReceived: Math.max(0, sent - lost), jitter: num(said?.jitter),
    }]),
  ];
}

const RANK: Record<Quality, number> = { good: 0, fair: 1, poor: 2 };

/**
 * My own network: the worse of what I send and what I receive. Of what I receive
 * the BEST voice counts. One that arrives badly may be a bad line at its own
 * end, and that is theirs to say; all of them badly is mine.
 */
export class MyLine {
  private readonly up = new StatsWindow();
  private readonly down = new Map<string, StatsWindow>();

  /** `voices`: those who are not muted. Of a muted person nothing comes, which
   *  is no loss, and of me nothing is counted while I am muted. */
  read(mine: Report, voices: Map<string, Report>, { muted, now = Date.now() }: { muted: boolean; now?: number }): QualitySample | null {
    const up = mine ? this.up.read(uplink(mine).filter((r) => !muted || r.type !== "inbound-rtp"), now) : null;
    let best: QualitySample | null = null;
    for (const [id, report] of voices) {
      if (!this.down.has(id)) this.down.set(id, new StatsWindow());
      const sample = this.down.get(id)!.read(report, now);
      if (!best || RANK[sample.state] < RANK[best.state]) best = sample;
    }
    for (const id of this.down.keys()) if (!voices.has(id)) this.down.delete(id);
    if (!up || !best) return up ?? best;
    return RANK[best.state] > RANK[up.state] ? best : up;
  }
}

/** What one device tells the others about itself, every two seconds. */
export type Word = { quality: Quality; away: boolean };
export const WORD_TOPIC = "praxis.line";

export const sayWord = (word: Word): Uint8Array<ArrayBuffer> => new TextEncoder().encode(JSON.stringify(word));

/** Only the known fields, of the known kinds. Anything else was not from us. */
export function readWord(bytes: Uint8Array): Word | null {
  try {
    const said = JSON.parse(new TextDecoder().decode(bytes)) as Partial<Word> | null;
    if (!said || !(String(said.quality) in RANK) || typeof said.away !== "boolean") return null;
    return { quality: said.quality as Quality, away: said.away };
  } catch {
    /* @silent:parse — not one of our words: nothing is known from it. */
    return null;
  }
}
