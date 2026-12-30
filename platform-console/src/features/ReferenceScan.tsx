/**
 * A scan on its way to being searchable (doc/DOCUMENT_LIBRARY.md §12): how far
 * the server is, the time left counting down, and Skip. It is worked out from
 * the pages left and what one takes now; before the first page, from what one took
 * on the last scans. A server that never read any says it shows after the first page.
 */
import { useEffect, useRef, useState } from "react";
import type { ReferenceFile } from "@/lib/api";
import { Button } from "@/components/ui";

const TICK_MS = 5000;
const pages = (n: number) => `${n} ${n === 1 ? "page" : "pages"}`;

function timeWords(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 1) return "less than a minute";
  if (minutes < 90) return `about ${minutes} ${minutes === 1 ? "minute" : "minutes"}`;
  return `about ${Math.round(minutes / 60)} hours`;
}

/** The time left, counting down by itself from what the server last said. */
function useTimeLeft(scan: ReferenceFile["scan"]): number | null {
  const said = scan?.state === "reading" ? scan.left_ms : null;
  const from = useRef(Date.now());
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    from.current = Date.now();
    setNow(Date.now());
    if (said === null) return;
    const t = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(t);
  }, [scan, said]);
  return said === null ? null : Math.max(0, said - (now - from.current));
}

export function ReferenceScan({ file, writable, onSet }: { file: ReferenceFile; writable: boolean; onSet: (on: boolean) => void }) {
  const left = useTimeLeft(file.scan);
  const { scan } = file;
  if (!scan) return null;
  if (scan.state === "ready") {
    return scan.hard ? <p className="muted" style={{ margin: "0 0 12px", fontSize: 13 }}>{pages(scan.hard)} of this scan {scan.hard === 1 ? "was" : "were"} hard to read. A search may miss words there.</p> : null;
  }
  const box = { background: "var(--panel-2)", borderRadius: 8, padding: "10px 12px", marginBottom: 12, fontSize: 13.5 };
  if (scan.state !== "reading") {
    return (
      <div className="row" style={{ ...box, justifyContent: "space-between", flexWrap: "wrap" }}>
        <span>{scan.state === "failed" ? "This scan could not be made searchable." : "This scan can be read, and its words are not searched."}</span>
        {writable && <Button size="sm" onClick={() => onSet(true)}>{scan.state === "failed" ? "Try Again" : "Make It Searchable"}</Button>}
      </div>
    );
  }
  const percent = Math.round((scan.done / Math.max(1, scan.total)) * 100);
  const what = file.words_state === "ready" ? `${pages(scan.total)} of this file ${scan.total === 1 ? "is a scan" : "are scans"}.` : `This is a scan of ${pages(file.pages ?? scan.total)}.`;
  const time = left === null ? "The time to make it searchable shows after the first page." : percent < 5 ? `Making it searchable takes ${timeWords(left)}.` : `Making it searchable: ${timeWords(left)} left.`;
  return (
    <div style={box}>
      <p style={{ margin: "0 0 8px" }}>{what} {time} You can leave this page. We will notify you when it is ready.</p>
      <div className="row" style={{ gap: 12 }}>
        <div role="progressbar" aria-label="Making It Searchable" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} style={{ flex: 1, height: 6, borderRadius: 3, background: "var(--line)", overflow: "hidden" }}>
          <div style={{ width: `${percent}%`, height: "100%", background: "var(--accent)" }} />
        </div>
        <span className="muted" style={{ fontSize: 12 }}>{scan.done} of {scan.total}</span>
        {writable && <Button size="sm" variant="ghost" onClick={() => onSet(false)}>Skip</Button>}
      </div>
    </div>
  );
}
