/**
 * A certified copy of emails, as its printed code opens it: who issued it, a
 * place to check the file, and the details of each email. Never the text of an
 * email (owner's decision, 24/12/2026).
 *
 * Every word comes from the server (mail/certified_copy/wording.js), because
 * the printed copy says the same things and the two must agree. The staff
 * app's copy of this page (client/src/features/public/mail-copy-view.tsx)
 * draws the same answer for a company with no website of its own.
 */
import * as React from "react";
import { FilePicker } from "@/components/ui/file-input";
import { UploadList } from "@/components/ui/upload-list";
import { Card } from "@/components/ui/card";
import { PublicApiError } from "@/lib/api";
import { useUpload } from "@/lib/use-upload";
import { reportLater } from "@/lib/report";
import { checkCopyFile, type FileAnswer } from "@/lib/verify-file-api";
import { Notice, Row } from "./verify-parts";

type Line = { label: string; value: string };
type Check = { state: "ok" | "warn" | "info"; text: string };

export type MailCopyPayload = {
  kind: "mail_copy";
  language?: "fr" | "en";
  status: "ISSUED" | "WITHDRAWN";
  words: Record<string, string>;
  lines: Line[];
  extent: string;
  emails: { n: number; title: string; lines: Line[]; checks: Check[] }[];
  issuer: {
    legal_name: string;
    rccm: string | null;
    niu: string | null;
    address: string | null;
  } | null;
};

/** The same cap as the server's (shared/http/upload.middleware.js). */
const MAX_BYTES = 25 * 1024 * 1024;

const MARK: Record<Check["state"], { sign: string; ink: string }> = {
  ok: { sign: "✓", ink: "text-ok" },
  warn: { sign: "!", ink: "text-warn" },
  info: { sign: "·", ink: "text-muted-foreground" },
};

function Lines({ lines }: { lines: Line[] }) {
  return (
    <dl>
      {lines.map((l) => (
        <Row key={l.label} label={l.label} value={<span className="[overflow-wrap:anywhere]">{l.value}</span>} />
      ))}
    </dl>
  );
}

function FileCheck({ code, words: w, lang }: { code: string; words: Record<string, string>; lang: string }) {
  const [answer, setAnswer] = React.useState<FileAnswer | null>(null);
  const [failure, setFailure] = React.useState<string | null>(null);
  const upload = useUpload({
    autoStart: false,
    types: ["application/pdf"],
    extensions: [".pdf"],
    maxFiles: 1,
    maxTotalBytes: MAX_BYTES,
    messages: { badType: w.fileNotPdf, tooMany: w.fileOne, totalTooBig: w.fileTooBig, unreadable: w.fileNotPdf },
  });
  const { items, setProgress, reset } = upload;
  const ready = items.find((it) => it.state === "ready" && it.file);
  const comparing = items.some((it) => it.state === "uploading" && it.percent >= 99);

  // One file and nothing else to fill in: it goes as soon as it is chosen.
  React.useEffect(() => {
    if (!ready?.file) return;
    setProgress(0);
    checkCopyFile(code, ready.file, { lang, onProgress: (pct) => setProgress(pct) })
      .then((found) => {
        setProgress(100, true);
        setAnswer(found);
      })
      .catch((e: unknown) => {
        reportLater(e, "copy file check");
        reset();
        setFailure(e instanceof PublicApiError && e.isRateLimited ? w.fileBusy : w.fileFailed);
      });
  }, [ready, code, lang, setProgress, reset, w]);

  const pick = (files: FileList | null) => {
    if (upload.busy) return;
    reset();
    setAnswer(null);
    setFailure(null);
    void upload.pick(files);
  };

  return (
    <Card padded as="section">
      <h2 className="text-lg font-semibold">{w.fileTitle}</h2>
      <p className="mt-1 text-sm text-muted-foreground">{w.fileBody}</p>
      <div
        className="mt-4 rounded-[var(--radius)] border border-dashed border-border p-5 text-center"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          pick(e.dataTransfer.files);
        }}
      >
        <FilePicker
          accept="application/pdf,.pdf"
          label={w.fileTitle}
          disabled={upload.busy}
          onPick={pick}
          className="inline-block"
          trigger={<span className="btn-surface inline-flex min-h-11 items-center justify-center rounded-[calc(var(--radius)-2px)] px-5 py-2 text-[0.9375rem] font-semibold">{answer ? w.fileAgain : w.filePick}</span>}
        />
      </div>
      <UploadList upload={upload} className="mt-3" />
      <div aria-live="polite" className="mt-3 space-y-3">
        {comparing && <p className="text-sm text-muted-foreground">{w.fileChecking}</p>}
        {failure && <Notice tone="warn" title={failure} />}
        {answer && (
          <Notice tone={answer.state} title={answer.title}>
            {answer.text}
          </Notice>
        )}
      </div>
      <p className="mt-4 text-sm text-muted-foreground">{w.paper}</p>
    </Card>
  );
}

export function MailCopyView({ code, copy, lang }: { code: string; copy: MailCopyPayload; lang: string }) {
  const w = copy.words;
  const withdrawn = copy.status === "WITHDRAWN";
  return (
    <div className="mt-6 space-y-6">
      <Notice tone={withdrawn ? "bad" : "ok"} title={withdrawn ? w.withdrawnTitle : w.issuedTitle}>
        {withdrawn ? w.withdrawnBody : w.issuedBody}
      </Notice>

      <section>
        <h2 className="text-lg font-semibold">{w.title}</h2>
        <div className="mt-2">
          <Lines lines={copy.lines} />
        </div>
      </section>

      <FileCheck code={code} words={w} lang={lang} />

      <section>
        <h2 className="text-lg font-semibold">{w.holds}</h2>
        <p className="mt-1 text-sm">{copy.extent}</p>
        <p className="mt-1 text-sm text-muted-foreground">{w.textKept}</p>
        <ol className="mt-4 space-y-4">
          {copy.emails.map((e) => (
            <li key={e.n} className="rounded-lg border border-border p-4">
              <h3 className="text-sm font-semibold">{e.title}</h3>
              <Lines lines={e.lines} />
              <p className="mt-3 text-xs font-semibold text-muted-foreground">{w.checked}</p>
              <ul className="mt-1 space-y-2">
                {e.checks.map((c) => (
                  <li key={c.text} className="flex items-start gap-2 text-sm">
                    <span aria-hidden className={`w-4 shrink-0 text-center font-semibold ${MARK[c.state].ink}`}>
                      {MARK[c.state].sign}
                    </span>
                    <span>{c.text}</span>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ol>
      </section>

      {copy.issuer && (
        <section>
          <h2 className="text-lg font-semibold">{w.issuer}</h2>
          <p className="mt-1 text-sm">
            {`${copy.issuer.legal_name}${copy.issuer.rccm ? ` · RCCM ${copy.issuer.rccm}` : ""}${copy.issuer.niu ? ` · NIU ${copy.issuer.niu}` : ""}`}
          </p>
          {copy.issuer.address && <p className="text-sm text-muted-foreground">{copy.issuer.address}</p>}
        </section>
      )}
    </div>
  );
}
