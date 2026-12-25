/**
 * The attachment strip under the editor.
 *
 * ── THE TOTAL IS ALWAYS VISIBLE, NOT JUST THE FAILURE ───────────────────────
 *
 * The 25 MB cap is on the whole message, so a person adding a fourth file has no
 * way to know they are about to be refused unless the running total is on
 * screen. Showing it only in the error is how someone loses a large upload and
 * has to start again.
 */
import * as React from "react";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import { Pill } from "@/components/ui/pill";
import { FilePicker } from "@/components/ui/image-upload";
import { compressImage } from "@/lib/image-compress";
import { fileSizeFmt } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";
import { InfoHint } from "@/components/ui/info-hint";
import { useCan } from "@/lib/route-access";
import { PaperclipIcon } from "@/components/ui/icons";
import type { AttachmentTray as Tray } from "@/lib/mail-api";

export const MAIL_ATTACHMENT_ACCEPT =
  "application/pdf,image/*,.doc,.docx,.xls,.xlsx,text/plain,text/csv";

export function AttachmentTray({
  tray,
  onRemove,
  onSecureLink,
  busy,
}: {
  tray: Tray | null;
  onRemove: (id: string) => void;
  /**
   * Swap a large attachment for a secure link (§9.4).
   *
   * Passed in rather than done here, because minting the link is the easy half:
   * the composer owns the editor the URL has to land in, and dropping the
   * attachment afterwards is its call, not the tray's.
   */
  onSecureLink?: (a: { email_attachment_id: string; vault_id?: string | null; filename?: string | null }) => void;
  busy?: boolean;
}) {
  // A secure link is POST /mail/secure-links, `create` on MOD-72.
  const can = useCan("MOD-72");
  if (!tray || tray.attachments.length === 0) return null;
  const pct = Math.min(100, Math.round((tray.total_bytes / tray.limit_bytes) * 100));
  // Inline images are referenced from the body by cid: and are not a separate
  // thing the reader downloads, so they are not listed as attachments.
  const files = tray.attachments.filter((a) => a.disposition !== "inline");

  return (
    <div className="border-t border-border px-3 py-2">
      <ul className="flex flex-wrap gap-1.5">
        {files.map((a) => (
          <li
            key={a.email_attachment_id}
            className="inline-flex items-center gap-1.5 rounded-md border border-border bg-muted/50 px-2 py-1 text-xs"
          >
            <span className="max-w-52 truncate">{a.filename || tr("file")}</span>
            <span className="num text-muted-foreground">{fileSizeFmt(Number(a.size_bytes || 0))}</span>
            <button
              type="button"
              disabled={busy}
              onClick={() => onRemove(a.email_attachment_id)}
              aria-label={tv("Remove {{name}}", { name: a.filename || tr("attachment") })}
              className="rounded px-0.5 text-muted-foreground hover:text-foreground disabled:opacity-40"
            >
              ×
            </button>
          </li>
        ))}
      </ul>

      <div className="mt-1.5 flex items-center gap-2">
        <div
          className="h-1 w-32 overflow-hidden rounded-full bg-muted"
          role="progressbar"
          aria-valuenow={pct}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label={tr("Attachment size used")}
        >
          <div
            className={cn("h-full rounded-full", pct > 90 ? "bg-destructive" : "bg-primary")}
            style={{ width: `${pct}%` }}
          />
        </div>
        <span className="num text-[0.6875rem] text-muted-foreground">
          {tv("{{used}} of {{limit}}", { used: fileSizeFmt(tray.total_bytes), limit: fileSizeFmt(tray.limit_bytes) })}
        </span>
        {tray.offer_secure_link && (
          <Pill tone="warn">{tr("Large: a secure link would be better")}</Pill>
        )}
      </div>

      {/* This used to say "arrives in a later release". It has arrived, and a
          promise left standing after the thing ships is worse than no promise:
          the operator reads it, believes the feature is missing, and attaches
          the 18 MB PDF anyway. */}
      {tray.offer_secure_link && (
        <div className="mt-1 space-y-1">
          {/* The fact on the page, the why behind the ⓘ (audit M16). */}
          <p className="flex items-center gap-1 text-[0.6875rem] text-muted-foreground">
            {tr("Large attachments are often refused.")}
            <InfoHint label={tr("About sending a link")}>
              {tr("Attachments this size are often rejected or filtered on the way in. A secure link expires, can be revoked, and tells you when it was opened.")}
            </InfoHint>
          </p>
          {onSecureLink && can("create") && (
            <div className="flex flex-wrap gap-1.5">
              {files
                // Only a file already in the vault can be served by a link —
                // one still uploading has nothing to point at.
                .filter((a) => a.vault_id)
                .map((a) => (
                  <Button
                    key={a.email_attachment_id}
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => onSecureLink(a)}
                  >
                    {tv("Send {{file}} as a Link", { file: a.filename || tr("this") })}
                  </Button>
                ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** The "attach" control. Kept next to the tray so the two stay consistent. */
export function AttachButton({
  onFiles,
  disabled,
}: {
  onFiles: (files: File[]) => void;
  disabled?: boolean;
}) {
  const [working, setWorking] = React.useState(false);

  /**
   * Images are compressed before they become attachments. Emailing a 6 MB phone
   * photo is the exact case this costs the most — the sender waits for it, the
   * recipient's mailbox keeps it, and it is a 400 KB picture.
   *
   * Profile is "document" ON PURPOSE, even for a holiday photo: that profile
   * keeps the SOURCE format, and an attachment must arrive as the kind of file
   * the recipient expects. A JPEG silently re-encoded to WebP is one their mail
   * client may refuse to preview and their colleague may not be able to open.
   * Non-images pass through untouched.
   */
  async function handle(files: FileList | null) {
    const picked = [...(files || [])];
    if (!picked.length) return;
    setWorking(true);
    try {
      const prepared = await Promise.all(
        picked.map(async (f) => (await compressImage(f, "document")).file),
      );
      onFiles(prepared);
    } finally {
      setWorking(false);
    }
  }

  return (
    <FilePicker
      variant="inline"
      accept={MAIL_ATTACHMENT_ACCEPT}
      label={tr("Attach")}
      multiple
      disabled={disabled || working}
      // A paperclip, square, the height of the Send button beside it (27 Nov
      // 2026): the composer footer is one row on a phone. The file input
      // underneath keeps "Attach" as its accessible name, and the title says
      // it on hover.
      triggerClassName="cursor-pointer"
      trigger={
        <span
          title={working ? tr("Preparing…") : tr("Attach")}
          className="grid h-9 w-9 place-items-center rounded-lg border text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          {working ? (
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden />
          ) : (
            <PaperclipIcon width={18} height={18} />
          )}
        </span>
      }
      onPick={(files) => void handle(files)}
    />
  );
}
