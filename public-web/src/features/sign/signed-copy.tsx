import * as React from "react";
import { useTranslation } from "react-i18next";
import { FilePicker } from "@/components/ui/file-input";
import { UploadList } from "@/components/ui/upload-list";
import { Button } from "@/components/ui/button";
import { DocumentIcon } from "@/components/ui/icons";
import { useUpload } from "@/lib/use-upload";
import { sendSignedCopy, type SignLink } from "@/lib/sign-api";

/*
 * "Send the Signed Copy" (SIG-27, owner, 31/12/2026). They used to be told to
 * answer the email: the scan reached a mailbox, and somebody had to file it.
 * Every page is previewed, reduced and sent with its progress (CLAUDE.md, client
 * rule three), one file at a time.
 */
const TYPES = ["application/pdf", "image/png", "image/jpeg", "image/webp"];
const EXTENSIONS = [".pdf", ".png", ".jpg", ".jpeg", ".webp"];
const MAX_BYTES = 10 * 1024 * 1024;

export function SendSignedCopy({
  link,
  explain,
  onSent,
  onStale,
}: {
  link: SignLink;
  /** Why a refused step failed, in the reader's words, and whether the page has to be read again. */
  explain: (e: unknown) => { message: string; stale: boolean };
  onSent: () => void;
  onStale: () => void;
}) {
  const { t } = useTranslation();
  const [error, setError] = React.useState<string | null>(null);
  // The one rule answers whatever breaks it.
  const rule = t("site.sign.copyTypes");
  const upload = useUpload({
    profile: "document",
    autoStart: false,
    types: TYPES,
    extensions: EXTENSIONS,
    maxFiles: 5,
    maxTotalBytes: MAX_BYTES,
    messages: {
      badType: rule,
      tooMany: rule,
      totalTooBig: rule,
      unreadable: t("site.upload.unreadable"),
    },
  });

  const send = async () => {
    const files = upload.items.filter((it) => it.file && it.state === "ready");
    if (!files.length) return;
    setError(null);
    upload.setProgress(0);
    const arrived: string[] = [];
    try {
      for (const it of files) {
        await sendSignedCopy(link, it.file as File, (pct) => upload.setProgress(Math.round((arrived.length * 100 + pct) / files.length)));
        arrived.push(it.id);
      }
      upload.setProgress(100, true);
      onSent();
    } catch (e) {
      // What has arrived is not sent twice: only the rest stays, to try again.
      upload.rewind();
      arrived.forEach(upload.remove);
      const why = explain(e);
      setError(why.message);
      if (why.stale) onStale();
    }
  };

  const choose = t(upload.count ? "site.sign.copyMore" : "site.sign.copyChoose");
  return (
    <div className="grid gap-3 border-t border-border pt-4">
      <h3 className="font-semibold">{t("site.sign.copyTitle")}</h3>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <FilePicker
          accept={[...EXTENSIONS, ...TYPES].join(",")}
          label={choose}
          multiple
          disabled={upload.busy}
          onPick={(files) => void upload.pick(files)}
          trigger={
            <span className="inline-flex min-h-[44px] items-center gap-2 rounded-[calc(var(--radius)-2px)] border border-dashed px-4 text-sm font-semibold hover:bg-[rgb(var(--ink)/0.03)]">
              <DocumentIcon size={18} />
              {choose}
            </span>
          }
        />
        <span className="text-xs text-muted-foreground">{rule}</span>
      </div>
      <UploadList upload={upload} />
      {error ? <p role="alert" className="text-sm font-medium text-[rgb(var(--bad))]">{error}</p> : null}
      {upload.count ? (
        <div>
          <Button onClick={() => void send()} disabled={upload.busy} loading={upload.items.some((it) => it.state === "uploading")}>
            {t("site.sign.copyTitle")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
