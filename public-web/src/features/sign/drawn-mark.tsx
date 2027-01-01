import * as React from "react";
import { useTranslation } from "react-i18next";
import { markFromPicture } from "@/lib/mark-picture";
import { useUpload } from "@/lib/use-upload";
import { FilePicker } from "@/components/ui/file-input";
import { UploadList } from "@/components/ui/upload-list";
import { SignaturePad } from "@/features/portal/ui/signature-pad";

const PICTURES = { types: ["image/png", "image/jpeg"], extensions: [".png", ".jpg", ".jpeg"] } as const;

/**
 * A drawn signature, or a picture of one: the same mark by two routes. A chunk
 * of its own, because it is the last thing a signer needs (sign-page.tsx).
 */
export function DrawnMark({ onMark, busy }: { onMark: (m: { image: string; picture: boolean } | null) => void; busy: boolean }) {
  const { t } = useTranslation();
  const [failed, setFailed] = React.useState(false);
  const picture = useUpload({
    // A signature prints as the person made it: never tonally corrected.
    profile: "brand",
    autoStart: false,
    ...PICTURES,
    maxFiles: 1,
    maxTotalBytes: 12 * 1024 * 1024,
    messages: {
      badType: t("site.sign.pictureType"),
      tooMany: t("site.sign.pictureFailed"),
      totalTooBig: t("site.sign.pictureFailed"),
      unreadable: t("site.sign.pictureFailed"),
    },
  });
  const item = picture.items[0] || null;
  const file = item?.state === "ready" ? item.file : null;
  const say = React.useRef(onMark);
  say.current = onMark;

  React.useEffect(() => {
    if (!file) return;
    let alive = true;
    markFromPicture(file).then(
      (image) => {
        if (alive) say.current({ image, picture: true });
      },
      () => {
        if (alive) setFailed(true);
      },
    );
    return () => {
      alive = false;
    };
  }, [file]);

  const clear = () => {
    picture.reset();
    setFailed(false);
    onMark(null);
  };

  return (
    <div className="grid gap-3">
      {item ? (
        <>
          <UploadList upload={{ ...picture, remove: clear }} />
          {failed ? <p role="alert" className="text-sm text-[rgb(var(--bad))]">{t("site.sign.pictureFailed")}</p> : null}
        </>
      ) : (
        <div>
          <p className="field-label">{t("site.signing.draw")}</p>
          <SignaturePad
            onChange={(image) => onMark(image ? { image, picture: false } : null)}
            label={t("site.signing.draw")}
            clearLabel={t("site.signing.clear")}
            padClassName="relative max-w-lg overflow-hidden rounded-[var(--radius)] border border-dashed border-border bg-white"
            lineClassName="pointer-events-none absolute inset-x-[18px] bottom-[34px] h-px bg-border"
            clearClassName="mt-1 text-sm font-semibold text-primary-ink underline-offset-2 hover:underline"
          />
        </div>
      )}
      <div className="flex flex-wrap items-center gap-4">
        <FilePicker
          accept="image/png,image/jpeg"
          label={t("site.sign.pictureLabel")}
          trigger={<span>{t(item ? "site.sign.pictureOther" : "site.sign.picture")}</span>}
          disabled={busy || item?.state === "preparing"}
          /* `relative`: the hidden box is laid out against its own label, so opening
             the picture window never scrolls the page away (SIG-05). */
          className="relative text-sm font-semibold text-primary-ink underline-offset-2 hover:underline"
          onPick={(files) => {
            const picked = files ? Array.from(files) : [];
            if (!picked.length) return;
            clear();
            void picture.pick(picked);
          }}
        />
        {item ? (
          <button type="button" className="text-sm font-semibold text-primary-ink underline-offset-2 hover:underline" onClick={clear} disabled={busy}>
            {t("site.sign.drawInstead")}
          </button>
        ) : null}
      </div>
    </div>
  );
}
