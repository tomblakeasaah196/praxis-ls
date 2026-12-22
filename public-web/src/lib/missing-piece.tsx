import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";

/**
 * What stands where a part of the page would not load, even after a reload
 * (`recoverChunk` in lib/error-reporting.ts). The rest of the page is there and
 * works; this says why a piece is not, and offers the one thing that helps.
 *
 * In the reporter's chunk, which is in memory before anything can fail: it is
 * needed exactly when nothing more can be fetched. So it is built only from
 * what the first paint already holds, wording included.
 */
export function MissingPiece() {
  const { t } = useTranslation();
  return (
    <div role="alert" className="flex flex-col items-center gap-4 p-6 text-center text-muted-foreground">
      <p>{t("errors.network")}</p>
      <Button onClick={() => window.location.reload()}>{t("site.crash.reload")}</Button>
    </div>
  );
}

/** For an extra the page is complete without. */
export const Nothing = () => null;
