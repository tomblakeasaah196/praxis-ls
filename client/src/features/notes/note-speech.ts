/**
 * Speaking a note instead of typing it: record, turn it into text with the
 * company's transcription service, write the words where the cursor is.
 *
 * NOT TIED TO WHAT IS ON SCREEN. The words belong to the note they were spoken
 * into. Leaving that note, or closing the window, stops the recording and still
 * writes down what was said, under the rest of it: nobody loses two minutes of
 * a meeting to a press on the wrong button. If it cannot be sent, the recording
 * is kept on this page until it is, or until the next one.
 *
 * The recording itself is not kept anywhere else. The server makes text of it
 * and drops it.
 */
import * as React from "react";
import { ApiError } from "@/lib/api-client";
import { reportFailure } from "@/lib/fault-capture";
import { tr } from "@/lib/i18n";
import { errMsg } from "@/lib/use-resource";
import * as api from "@/lib/notes-api";
import { addLines, sessionOf, tell } from "./note-sessions";

/** Opus at 24 kbps: five minutes is about 900 KB, and the server takes 1.4 MB. */
const BITS_PER_SECOND = 24_000;
const MAX_MS = 5 * 60_000;
/** A phone that ignores the rate above is stopped by size instead. */
const MAX_BYTES = 1_300_000;
/** Shorter than this is a press and a second press, not something said. */
const MIN_MS = 400;

export type Speech = { key: string | null; state: "off" | "starting" | "listening" | "writing"; since: number };
const OFF: Speech = { key: null, state: "off", since: 0 };

let now: Speech = OFF;
let recorder: MediaRecorder | null = null;
let media: MediaStream | null = null;
let timer: number | undefined;
const subs = new Set<() => void>();
/** How the note on screen takes words: at its cursor. */
const writers = new Map<string, (lines: string[]) => void>();

function set(next: Speech): void {
  now = next;
  subs.forEach((fn) => fn());
}
/** On every way out: a microphone left open is a recording light nobody can switch off. */
function release(): void {
  window.clearTimeout(timer);
  media?.getTracks().forEach((t) => t.stop());
  media = null;
  recorder = null;
}

const mimeType = () => ["audio/webm", "audio/mp4", "audio/ogg"].find((t) => MediaRecorder.isTypeSupported(t));
const toDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(tr("This recording could not be read. Record it again.")));
    reader.onloadend = () => resolve(String(reader.result || ""));
    reader.readAsDataURL(blob);
  });

async function writeDown(key: string, blob: Blob): Promise<void> {
  set({ key, state: "writing", since: Date.now() });
  try {
    const { text } = await api.transcribe(await toDataUrl(blob));
    const lines = text.split(/\n+/).map((l) => l.trim()).filter(Boolean);
    if (!lines.length) tell({ type: "problem", words: tr("No words were heard. Try again, closer to the microphone.") });
    // Deleted since: there is nowhere left to write it.
    else if (sessionOf(key)) (writers.get(key) ?? ((l: string[]) => addLines(key, l)))(lines);
  } catch (e) {
    reportFailure(e, { where: "my-notes speech" });
    // Refused for what it is: sending it again would be refused again.
    const final = e instanceof ApiError && [400, 403, 413, 422].includes(e.status);
    tell({ type: "problem", words: errMsg(e), again: final ? undefined : () => { if (now.state === "off") void writeDown(key, blob); } });
  } finally {
    set(OFF);
  }
}

export async function startSpeaking(key: string): Promise<void> {
  if (now.state !== "off") return;
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
    tell({ type: "problem", words: tr("This browser cannot record sound. Type instead.") });
    return;
  }
  set({ key, state: "starting", since: 0 });
  try {
    media = await navigator.mediaDevices.getUserMedia({ audio: true });
    // Left while the browser was asking.
    if (read().state !== "starting" || read().key !== key) return release();
    const type = mimeType();
    const rec = new MediaRecorder(media, { ...(type ? { mimeType: type } : {}), audioBitsPerSecond: BITS_PER_SECOND });
    recorder = rec;
    const parts: Blob[] = [];
    let bytes = 0;
    const since = Date.now();
    const full = () => {
      if (rec.state === "inactive") return;
      rec.stop();
      tell({ type: "notice", words: tr("A recording stops after five minutes. What you said is being written down. Press Speak to go on.") });
    };
    rec.ondataavailable = (e) => {
      if (e.data.size) parts.push(e.data);
      bytes += e.data.size;
      if (bytes > MAX_BYTES) full();
    };
    rec.onstop = () => {
      release();
      if (Date.now() - since < MIN_MS) set(OFF);
      else void writeDown(key, new Blob(parts, { type: type || "audio/webm" }));
    };
    rec.start(1000);
    timer = window.setTimeout(full, MAX_MS);
    set({ key, state: "listening", since });
  } catch {
    /* @silent:permission — refused, or no microphone: said to the person, who can type instead. */
    release();
    set(OFF);
    tell({ type: "problem", words: tr("The microphone could not be used. Allow it in your browser settings, or type instead.") });
  }
}

/** Stop, and write down what was said. */
export function stopSpeaking(): void {
  if (recorder && recorder.state !== "inactive") recorder.stop();
  else if (now.state === "starting") set(OFF);
}

/** The note `key` is on screen and takes words at its cursor. Returns its way out. */
export function takeWords(key: string, write: (lines: string[]) => void): () => void {
  writers.set(key, write);
  return () => {
    writers.delete(key);
    if (now.key === key) stopSpeaking();
  };
}

const subscribe = (fn: () => void) => {
  subs.add(fn);
  return () => {
    subs.delete(fn);
  };
};
const read = () => now;
export const useSpeech = (): Speech => React.useSyncExternalStore(subscribe, read, read);
