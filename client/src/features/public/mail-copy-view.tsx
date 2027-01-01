/**
 * A certified copy of emails, as its printed code opens it, for a company with
 * no website of its own. The website's version, and why the page never shows
 * the text of an email: public-web/src/features/verify/mail-copy-view.tsx.
 *
 * Every word comes from the server (mail/certified_copy/wording.js) in the
 * READER's language. The shared upload list speaks the staff member's, so this
 * page says how far the file has gone in its own line.
 */
import * as React from "react";
import { ApiError, uploadFile } from "@/lib/api-client";
import { useUpload } from "@/lib/use-upload";
import { FilePicker } from "@/components/ui/image-upload";
import { Callout } from "@/components/ui/callout";

type FileAnswer = { state: "ok" | "warn" | "bad"; title: string; text: string };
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
        <div
          key={l.label}
          className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-0.5 border-b border-border/60 py-2 last:border-0"
        >
          <dt className="text-sm text-muted-foreground">{l.label}</dt>
          <dd className="text-sm font-medium [overflow-wrap:anywhere]">{l.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function FileCheck({ code, words: w, lang }: { code: string; words: Record<string, string>; lang: string }) {
  const [refused, setRefused] = React.useState<string | null>(null);
  const upload = useUpload<FileAnswer>({
    send: (file, { onProgress, signal }) =>
      uploadFile<FileAnswer>(`/tenant/v/${encodeURIComponent(code)}/check?lang=${lang}`, file, { onProgress, signal }),
  });
  const item = upload.items[0];
  const answer = item?.state === "success" ? item.result : null;
  const sending = item?.state === "uploading" || item?.state === "compressing";
  const limited = item?.errorCause instanceof ApiError && item.errorCause.status === 429;
  const failure = refused || (item?.state === "error" ? (limited ? w.fileBusy : w.fileFailed) : null);

  const pick = (files: FileList | null) => {
    const file = files?.[0];
    if (!file || sending) return;
    upload.reset();
    if (!/\.pdf$/i.test(file.name) && file.type !== "application/pdf") setRefused(w.fileNotPdf);
    else if (file.size > MAX_BYTES) setRefused(w.fileTooBig);
    else {
      setRefused(null);
      void upload.pick([file]);
    }
  };

  return (
    <section className="lux-card p-5">
      <h2 className="text-title font-semibold">{w.fileTitle}</h2>
      <p className="mt-1 text-sm text-muted-foreground">{w.fileBody}</p>
      {/* Dropping is a pointer shortcut over the real file input inside, which
          is what the keyboard and a screen reader use (as in file-drop.tsx). */}
      {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions */}
      <div
        className="mt-4 rounded-lg border border-dashed border-border p-5 text-center"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          pick(e.dataTransfer.files);
        }}
      >
        <FilePicker
          variant="inline"
          accept="application/pdf,.pdf"
          label={w.fileTitle}
          disabled={sending}
          onPaste={false}
          onPick={pick}
          trigger={answer ? w.fileAgain : w.filePick}
          triggerClassName="btn-surface inline-flex min-h-10 cursor-pointer items-center rounded-md px-4 py-2 text-sm font-semibold"
        />
      </div>
      <div aria-live="polite" className="mt-3 space-y-3">
        {sending && (
          <p className="text-sm text-muted-foreground">
            {item.percent >= 99 ? w.fileChecking : `${w.fileSending} ${item.percent}%`}
          </p>
        )}
        {failure && <Callout tone="warn" title={failure} />}
        {answer && (
          <Callout tone={answer.state} title={answer.title}>
            {answer.text}
          </Callout>
        )}
      </div>
      <p className="mt-4 text-sm text-muted-foreground">{w.paper}</p>
    </section>
  );
}

export function MailCopyView({ code, copy, lang }: { code: string; copy: MailCopyPayload; lang: string }) {
  const w = copy.words;
  const withdrawn = copy.status === "WITHDRAWN";
  return (
    <div className="mt-6 space-y-6">
      <Callout tone={withdrawn ? "bad" : "ok"} title={withdrawn ? w.withdrawnTitle : w.issuedTitle}>
        {withdrawn ? w.withdrawnBody : w.issuedBody}
      </Callout>

      <section>
        <h2 className="text-title font-semibold">{w.title}</h2>
        <div className="mt-2">
          <Lines lines={copy.lines} />
        </div>
      </section>

      <FileCheck code={code} words={w} lang={lang} />

      <section>
        <h2 className="text-title font-semibold">{w.holds}</h2>
        <p className="mt-1 text-sm">{copy.extent}</p>
        <p className="mt-1 text-sm text-muted-foreground">{w.textKept}</p>
        <ol className="mt-4 space-y-4">
          {copy.emails.map((e) => (
            <li key={e.n} className="rounded-lg border border-border p-4">
              <h3 className="text-sm font-semibold">{e.title}</h3>
              <Lines lines={e.lines} />
              <p className="mt-3 text-xs font-semibold text-muted-foreground">{w.checked}</p>
              <ul className="mt-1 space-y-1">
                {e.checks.map((c) => (
                  <li key={c.text} className="flex items-start gap-2 text-sm">
                    <span aria-hidden className={`w-3 shrink-0 text-center font-semibold ${MARK[c.state].ink}`}>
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
          <h2 className="text-title font-semibold">{w.issuer}</h2>
          <p className="mt-1 text-sm">
            {`${copy.issuer.legal_name}${copy.issuer.rccm ? ` · RCCM ${copy.issuer.rccm}` : ""}${copy.issuer.niu ? ` · NIU ${copy.issuer.niu}` : ""}`}
          </p>
          {copy.issuer.address && <p className="text-sm text-muted-foreground">{copy.issuer.address}</p>}
        </section>
      )}
    </div>
  );
}
