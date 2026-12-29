/**
 * Reading aloud: from the top of the page being read, page after page, until it is
 * stopped or the text ends; or only the words that were selected. The voice is
 * the device's own (components/ai/speech.ts): free, and no server of ours is asked.
 *
 * WORDS STAY ON THE DEVICE unless they are public. Some voices of Chrome and Edge send
 * what they read to their maker: a contract, a payslip or a CV is read by a voice
 * installed on the device, or not at all, and the person is told why. Only a law may
 * be read by any voice (`mayLeave`), and whoever opens the reader has to say so.
 *
 * PAUSE IS A STOP THAT REMEMBERS. The browser's own pause ends the reading on an
 * Android phone and is forgotten after a while on a computer, so the sentence it
 * stopped in is said again from its start.
 */
import * as React from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { hasOwnVoice, hush, listVoices, noOwnVoice, sayAloud, speaks, wakeVoice } from "@/components/ai/speech";
import { reportFailure } from "@/lib/fault-capture";
import { tr } from "@/lib/i18n";
import type { ScanWords } from "./desk";
import { piecesOf, type Language, type Piece } from "./read-aloud";
import { pageWords } from "./words";

/** Pages with no words in a row before it says there is nothing to read: a plan, an unread scan. */
const EMPTY_PAGES = 5;

export type Listening = {
  /** This browser has a voice. */
  can: boolean;
  state: "off" | "on" | "paused";
  /** What is being said, to light it on its page. */
  at: Piece | null;
  start: (page: number) => void;
  /** Only these words. */
  say: (words: string, page: number) => void;
  pause: () => void;
  goOn: () => void;
  stop: () => void;
};

export function useListen({ doc, scanWords, language, mayLeave = false, onTrouble }: {
  doc: PDFDocumentProxy | null;
  scanWords?: ScanWords;
  language: Language;
  /** The words are public: a voice that sends them away may read them. */
  mayLeave?: boolean;
  onTrouble: (words: string) => void;
}): Listening {
  const [state, setState] = React.useState<Listening["state"]>("off");
  const [at, setAt] = React.useState<Piece | null>(null);
  const now = React.useRef({ scanWords, language, mayLeave, onTrouble });
  now.current = { scanWords, language, mayLeave, onTrouble };
  /** The reading under way. Another one, a pause or a stop makes a new one, and what the old one hears back is ignored. */
  const turn = React.useRef(0);
  const list = React.useRef<{ pieces: Piece[]; i: number; onward: boolean }>({ pieces: [], i: 0, onward: false });

  const stop = React.useCallback(() => {
    turn.current += 1;
    hush();
    setState("off");
    setAt(null);
  }, []);

  const run = React.useCallback(async (mine: number) => {
    if (!doc) return;
    const wordsOf = (n: number) => pageWords(doc, n, now.current.scanWords);
    /** The next pages with something on them. */
    const more = async (from: number) => {
      for (let n = from; n <= doc.numPages && n < from + EMPTY_PAGES; n += 1) {
        const text = await wordsOf(n);
        if (turn.current !== mine) return [];
        // Only to leave out what every page repeats: without it, a heading is read twice.
        const beside = text.trim() && doc.numPages > 1 ? await wordsOf(n > 1 ? n - 1 : 2).catch((e) => (reportFailure(e, { where: "reader.listen.beside" }), "")) : "";
        const pieces = piecesOf(n, text, beside, now.current.language);
        if (pieces.length) return pieces;
      }
      return [];
    };
    const next = async (): Promise<void> => {
      const queue = list.current;
      const piece = queue.pieces[queue.i];
      if (!piece) {
        const last = queue.pieces[queue.pieces.length - 1]?.page ?? 0;
        const pieces = queue.onward && last < doc.numPages ? await more(last + 1) : [];
        if (turn.current !== mine) return;
        if (!pieces.length) return stop();
        list.current = { ...queue, pieces, i: 0 };
        return next();
      }
      if (!now.current.mayLeave) {
        const own = await hasOwnVoice(piece.lang);
        if (turn.current !== mine) return;
        if (!own) {
          now.current.onTrouble(noOwnVoice(piece.lang));
          return stop();
        }
      }
      setAt(piece);
      const end = await sayAloud(piece.said, piece.lang, { mayLeave: now.current.mayLeave, tell: (words) => now.current.onTrouble(words) });
      if (turn.current !== mine) return;
      if (end !== "said") {
        // Something else took the voice, or the device has none that answers.
        if (end === "failed") now.current.onTrouble(tr("This device could not read the page aloud. Try again in a moment."));
        return stop();
      }
      queue.i += 1;
      return next();
    };
    try {
      if (!list.current.pieces.length) {
        const from = list.current.i;
        const pieces = await more(from);
        if (turn.current !== mine) return;
        if (!pieces.length) {
          now.current.onTrouble(tr("There are no words to read aloud here."));
          return stop();
        }
        list.current = { pieces, i: 0, onward: true };
      }
      await next();
    } catch (e) {
      if (turn.current !== mine) return;
      reportFailure(e, { where: "reader.listen" });
      now.current.onTrouble(tr("The words of this page did not arrive. Try again in a moment."));
      stop();
    }
  }, [doc, stop]);

  const begin = React.useCallback((what: typeof list.current) => {
    turn.current += 1;
    hush();
    wakeVoice();
    list.current = what;
    setAt(null);
    setState("on");
    void run(turn.current);
  }, [run]);

  const start = React.useCallback((page: number) => begin({ pieces: [], i: page, onward: true }), [begin]);
  const say = React.useCallback(
    (words: string, page: number) => {
      // Lit nowhere: the same words may stand on the page twice, and which were selected is not known here.
      const pieces = piecesOf(page, words, "", now.current.language).map((p) => ({ ...p, nth: -1 }));
      if (pieces.length) begin({ pieces, i: 0, onward: false });
    },
    [begin],
  );
  const pause = React.useCallback(() => {
    turn.current += 1;
    hush();
    setState("paused");
  }, []);
  const goOn = React.useCallback(() => begin(list.current), [begin]);

  React.useEffect(listVoices, []);
  // Another text, or the reader closed: nobody is left talking.
  React.useEffect(() => stop, [doc, stop]);

  return { can: speaks(), state, at, start, say, pause, goOn, stop };
}
