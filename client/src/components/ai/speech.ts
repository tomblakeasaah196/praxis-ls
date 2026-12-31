/**
 * Voice, both directions — dictating a question and hearing an answer.
 *
 * BOTH ARE THE BROWSER'S, NOT A MODEL'S. `speechSynthesis` and
 * `SpeechRecognition` ship in the platform, so this adds two genuinely useful
 * affordances without adding a vendor, a key, a budget line or a round trip.
 * That is the whole reason they are worth having at this stage: they are UI.
 *
 * WHY THEY MATTER ON THIS PRODUCT SPECIFICALLY. A logistics desk is not a desk
 * half the time. The person asking "what's blocking SBX-0142" is in a yard, at
 * a counter, or holding a phone in one hand and a delivery note in the other.
 * Dictation is faster than thumbs, and having a dispatch summary read out is the
 * difference between reading it now and reading it later.
 *
 * EVERYTHING DEGRADES TO NOTHING. `supported` is false on a browser without the
 * API — Firefox has no `SpeechRecognition` — and the callers render no button
 * at all rather than a dead one. A control that does nothing when pressed is
 * worse than an absent control, because the user spends a try finding out.
 */
import * as React from "react";
import { whichLanguage } from "@praxis/shared/text/which-language";
import i18n, { tr, tv } from "@/lib/i18n";

/**
 * The language a voice or a recogniser is told to use. Always told: left to
 * itself the browser takes the page's `<html lang>`, which is "en" for every
 * reader, so French was heard, and could be read out, as English (22/12/2026).
 */
export type SpeechLang = "en-GB" | "fr-FR";

const speechLang = (lang: string | null | undefined): SpeechLang =>
  String(lang || "").startsWith("fr") ? "fr-FR" : "en-GB";

/* ─────────────────────────── speaking ─────────────────────────── */

/** Strip the markdown so the voice reads prose, not asterisks and pipes. */
function speakable(text: string, lang: SpeechLang): string {
  return text
    .replace(/```[\s\S]*?```/g, lang === "fr-FR" ? " (code omis) " : " (code omitted) ")
    .replace(/\|/g, " ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[*_`#>]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * The language an answer is written in. Praxis answers in the language of the
 * question, not of the menus, so the text itself decides; the app's language
 * only settles an answer too short to tell ("5,940,000 XAF").
 */
function answerLang(text: string): SpeechLang {
  return speechLang(whichLanguage(text.replace(/```[\s\S]*?```/g, " ")) ?? i18n.language);
}

/**
 * True when the device lists its voices and none speaks this language: the
 * browser then reads French with an English voice, and the person should know
 * why it sounds wrong. It is said and the answer is still read, never refused,
 * because the list is not proof: Chrome fills it a moment after the first call,
 * and can fetch a voice it has not listed.
 */
function lacksVoice(lang: SpeechLang): boolean {
  const voices = window.speechSynthesis.getVoices?.() ?? [];
  const base = lang.slice(0, 2);
  return voices.length > 0 && !voices.some((v) => v.lang.toLowerCase().startsWith(base));
}

/**
 * Read an answer aloud, in the language it is written in. One utterance at a
 * time, app-wide.
 *
 * The `speakingId` is shared through a module-level subscriber set rather than a
 * context: two answers must never speak at once, and the surfaces that can
 * render an answer (drawer, workspace) are in different subtrees. Starting a
 * second utterance cancels the first, and every mounted toolbar learns about it.
 */
type Listener = (id: string | null) => void;
const listeners = new Set<Listener>();
let speaking: string | null = null;
/** Moves at each press: a voice still being looked for when another press comes is not used. */
let turn = 0;
/** Languages this page has already said it has no voice for: once is enough. */
const toldNoVoice = new Set<SpeechLang>();

function tellNoVoice(lang: SpeechLang, tell: (words: string) => void) {
  if (!lacksVoice(lang) || toldNoVoice.has(lang)) return;
  toldNoVoice.add(lang);
  const why = speechFailure(lang === "fr-FR" ? "no-french-voice" : "no-english-voice");
  if (why) tell(why);
}

function setSpeaking(id: string | null) {
  speaking = id;
  for (const l of listeners) l(id);
}

/**
 * What a failed dictation or read-aloud means, in words a person can act on,
 * or null when nothing went wrong that they need to hear about. Both used to
 * end silently: the microphone light went out and nobody said why (audit A12).
 */
export function speechFailure(code: string | undefined): string | null {
  switch (code) {
    case undefined:
    case "aborted":
    case "interrupted":
    case "canceled":
      return null; // stopped on purpose, by the person or by a newer request
    case "not-allowed":
    case "service-not-allowed":
      return tr("The microphone is blocked for this site. Allow it in the browser's site settings, then try again.");
    case "no-speech":
      return tr("No speech was heard. Tap the microphone and speak again.");
    case "audio-capture":
      return tr("No microphone was found on this device.");
    case "network":
      return tr("Dictation could not reach the browser's speech service. Check the connection and try again.");
    case "language-not-supported":
    case "language-unavailable":
      return tr("This browser cannot dictate or read aloud in that language.");
    case "no-french-voice":
      return tr("No French voice was found on this device, so this may not sound right. You can add one in the device's language settings.");
    case "no-english-voice":
      return tr("No English voice was found on this device, so this may not sound right. You can add one in the device's language settings.");
    case "synthesis-unavailable":
    case "synthesis-failed":
    case "audio-busy":
      return tr("This device could not read the answer aloud. Try again in a moment.");
    case "start-failed":
      return tr("Dictation could not start. Try again in a moment.");
    default:
      return tv("The browser stopped the speech feature ({{code}}).", { code });
  }
}

/** This browser has a voice. */
export const speaks = (): boolean => typeof window !== "undefined" && "speechSynthesis" in window;

/** A browser lists its voices some time after it is first asked: asked early, the first press finds them. */
export function listVoices(): void {
  if (speaks()) window.speechSynthesis.getVoices?.();
}

/** Nothing is said any more, an answer being read included. */
export function hush(): void {
  if (!speaks()) return;
  turn += 1;
  window.speechSynthesis.cancel();
  setSpeaking(null);
}

/** A phone lets a page speak only from a press, and words still on their way come after it: the voice is woken during the press. */
export function wakeVoice(): void {
  if (speaks()) window.speechSynthesis.speak(new SpeechSynthesisUtterance(""));
}

/**
 * The device's voice for a language: one that speaks on the device before one that
 * sends the words to its maker. Unless they `mayLeave`, only the first kind.
 */
function voiceFor(lang: SpeechLang, mayLeave: boolean): SpeechSynthesisVoice | null {
  const mine = (window.speechSynthesis.getVoices?.() ?? []).filter((v) => v.lang.toLowerCase().startsWith(lang.slice(0, 2)) && (mayLeave || v.localService === true));
  const rank = (v: SpeechSynthesisVoice) => (v.localService ? 2 : 0) + (v.lang.replace("_", "-") === lang ? 1 : 0);
  return mine.sort((a, b) => rank(b) - rank(a))[0] ?? null;
}

const LISTED_MS = 150;
const LISTED_TRIES = 10;
/** Whether a voice installed on this device speaks a language. The list may come a moment after the press: it is waited for. */
export async function hasOwnVoice(language: "fr" | "en"): Promise<boolean> {
  for (let i = 0; i < LISTED_TRIES && !(window.speechSynthesis.getVoices?.() ?? []).length; i += 1) await new Promise((r) => setTimeout(r, LISTED_MS));
  return voiceFor(speechLang(language), false) !== null;
}

/** Said instead of reading an answer: it holds the company's figures. */
const answerStays = (lang: SpeechLang): string =>
  lang === "fr-FR"
    ? tr("This device has no French voice of its own. Reading this answer with another one would send its words outside the company.")
    : tr("This device has no English voice of its own. Reading this answer with another one would send its words outside the company.");

/** Said instead of reading words that must stay in the company. */
export const noOwnVoice = (language: "fr" | "en"): string =>
  language === "fr"
    ? tr("This device has no French voice of its own. Reading this document with another one would send its words outside the company.")
    : tr("This device has no English voice of its own. Reading this document with another one would send its words outside the company.");

/** Held while it is said: Chrome forgets one nobody holds, and never says it ended. */
let saying: SpeechSynthesisUtterance | null = null;

/**
 * Say some words in the language they are in. `mayLeave`: they are public, so a voice
 * that sends them to its maker may say them; `tell` then hears it once when the device
 * has no voice at all. Otherwise nothing is said without a voice of the device's own.
 */
export function sayAloud(text: string, language: "fr" | "en", { mayLeave, tell }: { mayLeave: boolean; tell: (words: string) => void }): Promise<"said" | "stopped" | "failed"> {
  const lang = speechLang(language);
  const voice = voiceFor(lang, mayLeave);
  // With no voice named, the browser takes one itself, and it may be one that sends the words away.
  if (!voice && !mayLeave) return Promise.resolve("failed");
  if (mayLeave) tellNoVoice(lang, tell);
  return new Promise((resolve) => {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = lang;
    if (voice) u.voice = voice;
    u.onend = () => resolve("said");
    u.onerror = (e) => resolve(["interrupted", "canceled"].includes((e as { error?: string }).error ?? "") ? "stopped" : "failed");
    saying = u;
    window.speechSynthesis.speak(saying);
  });
}

export function useSpeech(onError?: (message: string) => void) {
  const fail = React.useRef(onError);
  fail.current = onError;
  const supported = speaks();
  const [current, setCurrent] = React.useState<string | null>(speaking);

  React.useEffect(() => {
    listVoices();
    listeners.add(setCurrent);
    return () => {
      listeners.delete(setCurrent);
    };
  }, []);

  // Stop on unmount of the LAST subscriber: navigating away mid-sentence and
  // having the page keep talking is a genuinely alarming bug to hit.
  React.useEffect(
    () => () => {
      if (listeners.size === 0 && supported) window.speechSynthesis.cancel();
    },
    [supported],
  );

  // Only with a voice installed on the device: an answer holds the company's figures,
  // and the browser's own pick may be one that sends the words to its maker.
  const toggle = React.useCallback(
    async (id: string, text: string) => {
      if (!supported) return;
      const stopping = speaking === id;
      hush();
      if (stopping) return;
      const mine = turn;
      setSpeaking(id);
      const lang = answerLang(text);
      if (!(window.speechSynthesis.getVoices?.() ?? []).length) wakeVoice();
      const own = await hasOwnVoice(lang === "fr-FR" ? "fr" : "en");
      if (turn !== mine) return;
      if (!own) {
        setSpeaking(null);
        fail.current?.(answerStays(lang));
        return;
      }
      const u = new SpeechSynthesisUtterance(speakable(text, lang));
      u.lang = lang;
      u.voice = voiceFor(lang, false);
      u.rate = 1.05; // Default reads slightly ponderously for operational prose.
      u.onend = () => turn === mine && setSpeaking(null);
      u.onerror = (e) => {
        if (turn === mine) setSpeaking(null);
        const why = speechFailure((e as { error?: string }).error);
        if (why) fail.current?.(why);
      };
      saying = u;
      window.speechSynthesis.speak(saying);
    },
    [supported],
  );

  return { supported, speakingId: current, toggle };
}

/* ────────────────────────── dictating ────────────────────────── */

export type RecognitionLike = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onresult:
    | ((e: {
        resultIndex: number;
        results: ArrayLike<
          ArrayLike<{ transcript: string }> & { isFinal: boolean }
        >;
      }) => void)
    | null;
  onend: (() => void) | null;
  onerror: ((e: { error?: string }) => void) | null;
};

/**
 * The constructor, under either of its two names, or null.
 *
 * Exported because the chat's voice notes need the SAME lookup: the browser's
 * recogniser is what transcribes a clip when the workspace has no provider
 * (`features/comms/chat/browser-transcribe.ts`). A second copy of this would
 * be a second place to remember `webkitSpeechRecognition` — and the one that
 * forgot it would report "your browser can't" on the browser that can.
 */
export function recognitionCtor(): (new () => RecognitionLike) | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as Record<string, unknown>;
  return (w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null) as
    (new () => RecognitionLike) | null;
}

/**
 * Dictate into the composer.
 *
 * INTERIM RESULTS ARE ON, and that is the difference between this feeling like
 * a microphone and feeling like a form submission. Words appear as they are
 * said, so the user can see it is working and stop when it has gone wrong,
 * rather than speaking a whole sentence into silence and hoping.
 *
 * THE PERSON SAYS WHICH LANGUAGE, every time (owner, 22/12/2026). The recogniser
 * does not guess: told the wrong one it writes fluent nonsense and reports no
 * error. The app's own language does not settle it either: a person can keep
 * Praxis in English and speak French.
 *
 * The transcript is delivered through `onText` as the FULL text to date, not as
 * deltas — the composer owns the input value, and a delta protocol between two
 * components that both think they own a string is how you get duplicated words.
 */
export function useDictation(
  onText: (text: string) => void,
  onError?: (message: string) => void,
) {
  const fail = React.useRef(onError);
  fail.current = onError;
  const supported = recognitionCtor() !== null;
  const [listening, setListening] = React.useState(false);
  const ref = React.useRef<RecognitionLike | null>(null);
  // Latest callback in a ref: the recognition object is created once, and a
  // handler bound to the first render's closure would write to a stale setter.
  const sink = React.useRef(onText);
  sink.current = onText;

  const stop = React.useCallback(() => {
    ref.current?.stop();
    setListening(false);
  }, []);

  /** Stop and drop what is still being recognised: the text has been sent, and
   *  a last result arriving after that would refill the empty box. */
  const discard = React.useCallback(() => {
    const rec = ref.current;
    ref.current = null;
    rec?.abort();
    setListening(false);
  }, []);

  const start = React.useCallback((lang: SpeechLang) => {
    const Ctor = recognitionCtor();
    if (!Ctor) return;
    // One recogniser at a time. A person who stops and picks the other language
    // must not have the first one's late result written over the second's.
    ref.current?.abort();
    const rec = new Ctor();
    ref.current = rec;
    rec.lang = lang;
    rec.continuous = true;
    rec.interimResults = true;
    let settled = "";
    rec.onresult = (e) => {
      if (ref.current !== rec) return;
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        const t = r[0]?.transcript ?? "";
        if (r.isFinal) settled += t;
        else interim += t;
      }
      sink.current((settled + interim).trimStart());
    };
    rec.onend = () => {
      if (ref.current === rec) setListening(false);
    };
    rec.onerror = (e) => {
      if (ref.current !== rec) return;
      setListening(false);
      const why = speechFailure(e.error);
      if (why) fail.current?.(why);
    };
    try {
      rec.start();
      setListening(true);
    } catch (e) {
      // Already started, or the browser refused outright. Either way the
      // honest state is "not listening", and the person is told why.
      setListening(false);
      const blocked = (e as { name?: string }).name === "NotAllowedError";
      fail.current?.(
        speechFailure(blocked ? "not-allowed" : "start-failed") ??
          tr("Dictation could not start."),
      );
    }
  }, []);

  React.useEffect(
    () => () => {
      ref.current?.abort();
    },
    [],
  );

  return {
    supported,
    listening,
    start,
    stop,
    discard,
  };
}
