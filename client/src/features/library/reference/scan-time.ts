/**
 * How long until a scan can be searched, in words, counting down by itself
 * between two answers of the server; and the line its readers get meanwhile.
 */
import * as React from "react";
import { tn, tr, tv } from "@/lib/i18n";
import type { ReferenceFile } from "@/lib/reference-api";

const MINUTE = 60_000;
/** How often the time left is counted again between two answers of the server. */
const TICK_MS = 5000;

/** "about 8 minutes": never closer than it is known. */
export function timeWords(ms: number): string {
  const minutes = Math.round(ms / MINUTE);
  if (minutes < 1) return tr("less than a minute");
  if (minutes < 90) return tn(minutes, "about 1 minute", "about {{n}} minutes");
  return tn(Math.round(minutes / 60), "about 1 hour", "about {{n}} hours");
}

/** The time left, counting down by itself from what the server last said. */
export function useTimeLeft(scan: ReferenceFile["scan"]): number | null {
  const said = scan?.state === "reading" ? scan.left_ms : null;
  const from = React.useRef(Date.now());
  const [now, setNow] = React.useState(Date.now());
  // Each answer is a new object: the count starts again from it.
  React.useEffect(() => {
    from.current = Date.now();
    setNow(Date.now());
    if (said === null) return;
    const t = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(t);
  }, [scan, said]);
  return said === null ? null : Math.max(0, said - (now - from.current));
}

/** What a reader is told while the pages of a scan are read, or null. */
export function preparing(file: ReferenceFile, left: number | null): string | null {
  if (file.scan?.state !== "reading") return null;
  if (file.words_state === "ready") return tr("Some of its pages are scans. Search on those is being prepared.");
  return left === null
    ? tr("Search is being prepared. You can read in the meantime.")
    : tv("Search is being prepared, {{time}} left. You can read in the meantime.", { time: timeWords(left) });
}
