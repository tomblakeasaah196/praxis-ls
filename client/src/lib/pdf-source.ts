/**
 * A PDF to read, from a file already here or a few pages at a time.
 *
 * The Learning texts go up to 50 MB: `pieces` asks the server only for the
 * parts of the file the pages on screen need, so page 400 of a code of laws
 * opens on a phone without the 399 before it. pdf.js finds which bytes those
 * are; this file fetches them, asks again when one is lost on the way, and says
 * so when it stays lost, because pdf.js itself would wait for it for ever.
 */
import type { PDFDocumentProxy } from "pdfjs-dist";
import { ApiError, isNetworkError } from "@/lib/api-client";
import { readBlob } from "@/lib/pdf-print";
import { loadPdfjs } from "@/lib/pdfjs";
import { reportFailure } from "@/lib/fault-capture";

export type PdfSource =
  | { kind: "blob"; blob: Blob }
  /** `read` answers the bytes from `from` up to `to`, not included. */
  | {
      kind: "pieces";
      bytes: number;
      read: (from: number, to: number, signal: AbortSignal) => Promise<Uint8Array>;
      /** Where its pages are (src/services/pdf-map.js), to place after its last byte; null when it has none. */
      map: (signal: AbortSignal) => Promise<Uint8Array | null>;
    };

/** Bytes that did not arrive: what went wrong, and a way to ask for them again. */
export type Lost = { error: unknown; retry: () => void };
export type OpenPdf = { doc: PDFDocumentProxy; close: () => void };

/** Asked for at a time: a page of text is one or two of these, and each costs a trip to the server. */
const PIECE = 256 * 1024;
const TRIES = 3;
const HOW = { isEvalSupported: false, useSystemFonts: true } as const;

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const passing = (e: unknown) => isNetworkError(e) || (e instanceof ApiError && [502, 503, 504].includes(e.status));

export async function openPdf(source: PdfSource, onLost: (lost: Lost | null) => void, signal: AbortSignal): Promise<OpenPdf> {
  const pdfjs = await loadPdfjs();
  if (source.kind === "blob") {
    const task = pdfjs.getDocument({ data: new Uint8Array(await readBlob(source.blob)), ...HOW });
    return { doc: await task.promise, close: () => void task.destroy() };
  }

  const stop = new AbortController();
  signal.addEventListener("abort", () => stop.abort(), { once: true });
  let waiting: [number, number][] = [];
  const map = await source.map(stop.signal).catch((e) => {
    // It opens without one, with more of the file to fetch.
    if (!stop.signal.aborted) reportFailure(e, { where: "reader page map" });
    return null;
  });
  const length = source.bytes + (map?.length ?? 0);
  /** The file, and the map right after it. */
  const read = async (from: number, to: number) => {
    const inFile = from < source.bytes ? await source.read(from, Math.min(to, source.bytes), stop.signal) : new Uint8Array();
    if (!map || to <= source.bytes) return inFile;
    const after = map.subarray(Math.max(0, from - source.bytes), to - source.bytes);
    const both = new Uint8Array(inFile.length + after.length);
    both.set(inFile);
    both.set(after, inFile.length);
    return both;
  };
  const range = new pdfjs.PDFDataRangeTransport(length, null);
  const ask = async (from: number, to: number) => {
    for (let attempt = 1; ; attempt += 1) {
      try {
        const got = await read(from, to);
        if (!stop.signal.aborted) range.onDataRange(from, got);
        return;
      } catch (error) {
        if (stop.signal.aborted) return;
        if (passing(error) && attempt < TRIES) {
          await pause(attempt * 1000);
          continue;
        }
        waiting.push([from, to]);
        onLost({ error, retry: again });
        return;
      }
    }
  };
  function again() {
    const all = waiting;
    waiting = [];
    onLost(null);
    for (const [from, to] of all) void ask(from, to);
  }
  range.requestDataRange = (from: number, to: number) => void ask(from, to);
  // The connection coming back is the retry nobody has to press.
  const back = () => waiting.length > 0 && again();
  window.addEventListener("online", back);
  const task = pdfjs.getDocument({ range, length, rangeChunkSize: PIECE, disableAutoFetch: true, disableStream: true, ...HOW });
  const close = () => {
    window.removeEventListener("online", back);
    stop.abort();
    void task.destroy();
  };
  signal.addEventListener("abort", close, { once: true });
  return { doc: await task.promise, close };
}
