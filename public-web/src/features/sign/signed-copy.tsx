import * as React from "react";
import { useTranslation } from "react-i18next";
import { FilePicker } from "@/components/ui/file-input";
import { UploadList } from "@/components/ui/upload-list";
import { DocumentIcon } from "@/components/ui/icons";
import { ProveIt, type Who } from "@/components/signing/prove-it";
import { useUpload } from "@/lib/use-upload";
import { sendSignedCopy, type SignLink } from "@/lib/sign-api";

/*
 * "Send the Signed Copy" (SIG-27, owner, 31/12/2026). They used to be told to
 * answer the email: the scan reached a mailbox, and somebody had to file it.
 * Every page is previewed, reduced and sent with its progress (CLAUDE.md, client
 * rule three), one file at a time, all of them under one name and one code
 * (SIG-33).
 */
const TYPES = ["application/pdf", "image/png", "image/jpeg", "image/webp"];
const EXTENSIONS = [".pdf", ".png", ".jpg", ".jpeg", ".webp"];
const MAX_BYTES = 10 * 1024 * 1024;

type Props = Pick<React.ComponentProps<typeof ProveIt>, "signer" | "ask" | "explain" | "onDone" | "onStale">;

export function SendSignedCopy({ link, ...rest }: Props & { link: SignLink }) {
  const { t } = useTranslation();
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

  const ready = upload.items.filter((it) => it.file && it.state === "ready");
  const send = async (who: Who) => {
    const files = ready;
    upload.setProgress(0);
    const arrived: string[] = [];
    try {
      for (const it of files) {
        await sendSignedCopy(link, who, it.file as File, (pct) => upload.setProgress(Math.round((arrived.length * 100 + pct) / files.length)));
        arrived.push(it.id);
      }
      upload.setProgress(100, true);
    } catch (e) {
      // What has arrived is not sent twice: only the rest stays, to try again.
      upload.rewind();
      arrived.forEach(upload.remove);
      throw e;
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
      {upload.count ? <ProveIt {...rest} ready={ready.length > 0 && !upload.busy} send={t("site.sign.copyTitle")} act={send} /> : null}
    </div>
  );
}
