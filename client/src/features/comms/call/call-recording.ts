/**
 * This device's half of a call's recording: the recorder, the queue its parts go
 * up through, and the word that says how many there are. In a call of two it is
 * one of the two sides; in a group it is one person's seat, and each time they
 * come in (`stay`) is a recording of its own, with its own numbers and its own
 * last word (group-recording.ts).
 *
 * A part is transcribed as soon as it is up, during the call. "Complete" is said
 * once, when the call is over: a call that is parked for another one, moves to
 * another device or loses its page goes on being recorded later, under the next
 * numbers (owner, 29/12/2026, points 15 to 19).
 */
import type { GroupCallView, GroupStanding } from "@/lib/group-call-api";
import { completeCallRecording, getCallState, uploadCallPart, type CallSpeaker, type CallState } from "@/lib/smartcomm-api";
import { ApiError } from "@/lib/api-client";
import { tokenStore } from "@/lib/token-store";
import i18n from "@/lib/i18n";
import { CallRecorder } from "./call-recorder";
import { inTime } from "./call-disk";
import { UploadOutbox, indexedDbPieces, indexedDbStore, itemId, type OutboxItem } from "./call-upload-outbox";
import {
  callIsHeld, forgetCall, isTaken, memoryIsBack, oneTabAtATime, rememberedCalls, rememberPart, type CallHere,
} from "./call-memory";

/** The caller's app language, which is also the draft language. */
const appLanguage = (): "en" | "fr" => (String(i18n.language || "en").startsWith("fr") ? "fr" : "en");

/* ── Up ──────────────────────────────────────────────────────────────────── */

/** The numbers of each stay in a group begin after its own hundred: part 3 of the
 *  second is 103 (smartcomm.call.sides.js on the server). */
const STAY_NUMBERS = 100;
const numberOf = ({ stay, index }: { stay?: number; index: number }): number => (stay ? (stay - 1) * STAY_NUMBERS + index : index);

/** Where a queued part or declaration goes. */
async function sendItem(item: OutboxItem): Promise<void> {
  if (!item.key) return sendBy(item, null);
  try {
    await sendBy(item, item.key);
  } catch (err) {
    // The key's ten minutes are over; whoever is signed in has a little longer.
    if (!(err instanceof ApiError) || err.status !== 401 || !tokenStore.getAccess()) throw err;
    await sendBy(item, null);
  }
}

async function sendBy(item: OutboxItem, key: string | null): Promise<void> {
  if (item.kind === "complete") {
    await completeCallRecording(item.callId, { side: item.side, parts: item.parts, ...(item.stay ? { stay: item.stay } : {}) }, key);
    return;
  }
  const ext = item.mimeType.includes("mp4") ? "mp4" : item.mimeType.includes("ogg") ? "ogg" : "webm";
  const file = new File([item.blob], `${item.side}-${numberOf(item)}.${ext}`, {
    type: item.mimeType || "audio/webm",
  });
  await uploadCallPart(item.callId, file, {
    side: item.side,
    part_index: numberOf(item),
    part_count: item.index,
    duration_ms: Math.min(125_000, Math.round(item.durationMs)),
    ...(item.startedMs === undefined ? {} : { started_ms: item.startedMs }),
    language: item.language,
  }, key);
}

let outbox: UploadOutbox | null = null;
/** The upload queue, created on first use (IndexedDB is opened lazily). */
export function callUploads(): UploadOutbox {
  outbox ??= new UploadOutbox({
    store: indexedDbStore(),
    pieces: indexedDbPieces(),
    send: sendItem,
    onLost: (item) => {
      if (item.kind === "part" && now?.callId === item.callId) now.onLost();
    },
  });
  return outbox;
}

/** The highest part of this side's recording that this browser has written. */
export const lastPartHere = (callId: string, side: CallSpeaker, stay?: number): Promise<number> =>
  inTime(callUploads().lastPart(callId, side, stay), 0).catch(() => {
    /* @silent:storage — nothing can be read: what the page remembered it is. */
    return 0;
  });

/** This side has `parts` of this call, and no more are coming. */
export const declareRecording = ({ callId, side, stay, key }: Recorded, parts: number): Promise<void> => callUploads().add({
  id: itemId({ kind: "complete", callId, side, stay }),
  kind: "complete",
  callId,
  side,
  ...(stay ? { stay } : {}),
  parts,
  key,
  createdAt: Date.now(),
  attempts: 0,
});

/* ── What a page that is gone left behind ────────────────────────────────── */

/** Without locks, a piece this young may still belong to a page that records. */
const STILL_WRITING_MS = 10_000;
/** A call another page is on is looked at again after this. */
const LOOK_AGAIN_MS = 60_000;

/**
 * On app load: send what a closed page had queued (audit E11), put together the
 * part it was still recording, and say "complete" for a call that is over and
 * that nobody comes back to. A group can be over for its person and go on for the
 * others.
 */
export async function resumeCallUploads(): Promise<void> {
  try {
    await memoryIsBack();
    await callUploads().resume();
    await oneTabAtATime("praxis.call.pieces", async () => {
      const left = await callUploads().gather(async (callId, savedAt) =>
        !isTaken(callId) && ((await callIsHeld(callId)) ?? Date.now() - savedAt < STILL_WRITING_MS));
      if (left.length) setTimeout(() => void resumeCallUploads(), LOOK_AGAIN_MS);
      for (const call of rememberedCalls()) {
        if ((await callIsHeld(call.callId)) || isTaken(call.callId) || !(await isOver(call))) continue;
        if (call.part) await declareRecording(call, call.part);
        forgetCall(call.callId, call.page);
      }
    });
  } catch {
    /* @silent:storage — nothing stored, or storage refused: nothing to resume. */
  }
}

async function isOver({ callId, key, stay }: CallHere): Promise<boolean> {
  try {
    // It answers for a group as well, with this person's own place on it.
    const now = (await getCallState(callId, key)) as CallState | GroupStanding | GroupCallView;
    if (now.status !== "IN_CALL" && now.status !== "RINGING") return true;
    if (now.kind !== "GROUP") return false;
    // I am out of it, or in it again by another way: this coming in is over.
    return now.my_state !== "JOINED" || ("stay" in now && !!now.stay && now.stay !== stay);
  } catch (err) {
    /* @silent:parse — no answer: the next start of the app asks again. A
       refusal says that nobody here has anything to do with it any more. */
    return err instanceof ApiError && [401, 403, 404].includes(err.status);
  }
}

/* ── The recorder ────────────────────────────────────────────────────────── */

type Recorded = { callId: string; side: CallSpeaker; stay?: number; key: string | null };
type Recording = Recorded & {
  rec: CallRecorder | null;
  /** The first number this page may use, and how many there were before it. */
  first: number;
  known: number;
  onLost: () => void;
};
let now: Recording | null = null;
/** Settles once every recording that was stopped is in the queue. */
let queued: Promise<unknown> = Promise.resolve();
export const recordingQueued = (): Promise<unknown> => queued;
/** The call being recorded here right now. A device records one at a time. */
export const recordingOn = (): string | null => now?.callId ?? null;

/**
 * Start recording this side. Once per call here: a second start is nothing.
 * Each part is a complete file (audit A3).
 */
export function startRecording(of: Recorded & {
  stream: MediaStream | null;
  muted: boolean;
  held: boolean;
  first: number;
  known: number;
  /** How long ago the call was answered, in ms; a group, when the second person came in. */
  callMs: () => number;
  onLost: () => void;
}): void {
  if (now) return;
  const { callId, side, stay, key } = of;
  const whose: Recorded = { callId, side, ...(stay ? { stay } : {}), key };
  const mine: Recording = { ...whose, rec: null, first: of.first, known: of.known, onLost: of.onLost };
  now = mine;
  if (!of.stream) return;
  const language = appLanguage();
  const part = { ...whose, language };
  const rec = new CallRecorder({
    callId,
    side,
    language,
    firstPart: of.first,
    deps: {
      callMs: of.callMs,
      onPiece: (piece) => {
        // From here on there is something under this number.
        if (piece.n === 0) rememberPart(callId, piece.index);
        void callUploads().keepPiece({ ...part, ...piece });
      },
      onPart: (closed) => callUploads().add({
        ...part,
        ...closed,
        id: itemId({ ...whose, kind: "part", index: closed.index }),
        kind: "part",
        createdAt: Date.now(),
        attempts: 0,
      }),
      onLost: of.onLost,
    },
  });
  mine.rec = rec;
  // Muted while the call was still connecting: the recording starts silent too.
  rec.setMuted(of.muted);
  rec.hold(of.held);
  rec.arm(of.stream).catch(() => {
    /* @silent:teardown — this browser will not record (no MediaRecorder, or a
       device that refuses a second consumer of the track). The call is
       unaffected; the side declares what there was before. */
    mine.rec = null;
  });
}

/**
 * Stop, fire and forget. It must run while the microphone is still open: the
 * last part, and the word that there are no more (`complete`), then go through
 * the queue on their own.
 */
export function stopRecording({ complete }: { complete: boolean }): void {
  const mine = now;
  now = null;
  if (!mine) return;
  const closed = (mine.rec ? mine.rec.finish() : Promise.resolve({ parts: 0, lost: 0 }))
    .then((out) => (complete ? declareRecording(mine, out.parts >= mine.first ? out.parts : mine.known) : undefined))
    .catch(() => {
      /* @silent:storage — the outbox keeps what it could not send, and the
         server's deadline finalises a side that never declared. */
    });
  queued = Promise.all([queued, closed]);
}

export const muteRecording = (muted: boolean): void => now?.rec?.setMuted(muted);
export const holdRecording = (on: boolean): void => now?.rec?.hold(on);
/** The call has another microphone: the next part is on it. */
export const recordFrom = (stream: MediaStream): void => void now?.rec?.retarget(stream);
