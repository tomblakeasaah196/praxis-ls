/**
 * The salary advance agreement, on screen (B-08, B-09; CEO demo 3 Dec 2026).
 *
 * ── WHY "READ THE FULL AGREEMENT" TOOK SEVERAL CLICKS ──────────────────────
 *
 * The button downloaded the PDF. Every PDF is a headless browser launched on
 * the server, so each click was seconds of nothing on the screen; the button
 * stayed live, so people clicked again and queued another render; and what
 * finally arrived was a file in the Downloads folder, not the agreement on the
 * screen. HR's Agreement button was worse: it opened a window AFTER the fetch,
 * and a render slower than the browser's allowance for a click-opened window
 * was silently popup-blocked.
 *
 * So reading is now a dialog that opens on the click and fetches the HTML the
 * PDF is printed from (`/agreement/view`): the same template, data and seals,
 * in milliseconds, with a placeholder while it comes. The PDF is only the
 * Download button, which shows it is working and cannot be pressed twice.
 *
 * ── WHICH LANGUAGE ─────────────────────────────────────────────────────────
 *
 * It opens in the reader's own language, or the signed one once signed
 * (`agreement-language.ts`). English, French and both side by side are one
 * choice that drives what is on screen, what Print prints and what Download
 * saves, so what you see is what you get. A copy in the language that was not
 * signed says it is a translation on the page itself.
 */
import * as React from "react";
import { tr } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { Pill } from "@/components/ui/pill";
import { Segmented } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { errMsg, useResource } from "@/lib/use-resource";
import * as hrApi from "@/lib/hr-api";
import { openingLanguage } from "./agreement-language";

export function AgreementViewer({
  request,
  scope,
  onClose,
}: {
  request: hrApi.AdvanceRequest;
  /** `self` reads through the employee's own routes, `hr` through MOD-17's. */
  scope: "self" | "hr";
  onClose: () => void;
}) {
  const id = request.salary_advance_request_id;
  const [lang, setLang] = React.useState<hrApi.AgreementLanguage>(() => openingLanguage(request));
  const view = useResource(() => hrApi.viewAdvanceAgreement(id, lang, scope), [id, lang, scope]);
  const frame = React.useRef<HTMLIFrameElement>(null);

  // One download at a time: the button says it is working, and a second press
  // while the PDF renders does nothing rather than queue another render.
  const [downloading, setDownloading] = React.useState(false);
  const inFlight = React.useRef(false);
  const [error, setError] = React.useState<string | null>(null);

  async function download() {
    if (inFlight.current) return;
    inFlight.current = true;
    setDownloading(true);
    setError(null);
    try {
      await hrApi.downloadAdvanceAgreement(request, lang, scope);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      inFlight.current = false;
      setDownloading(false);
    }
  }

  const signed = request.signed_language || view.data?.signed_language || null;

  return (
    <Modal
      open
      onClose={onClose}
      title={tr("Salary Advance Agreement")}
      description={request.doc_number || undefined}
      size="xl"
      footer={
        <>
          <Button type="button" variant="outline" onClick={onClose}>
            {tr("Close")}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={!view.data}
            onClick={() => frame.current?.contentWindow?.print()}
          >
            {tr("Print")}
          </Button>
          <Button type="button" loading={downloading} disabled={downloading} onClick={() => void download()}>
            {tr("Download PDF")}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Segmented
            label={tr("Agreement Language")}
            value={lang}
            onChange={setLang}
            options={[
              { value: "en", label: tr("English") },
              { value: "fr", label: tr("French") },
              { value: "both", label: tr("Both") },
            ]}
          />
          {signed && <Pill tone="ok">{signed === "fr" ? tr("Signed in French") : tr("Signed in English")}</Pill>}
        </div>
        {view.error ? (
          <ErrorState message={view.error} />
        ) : !view.data ? (
          <Skeleton className="h-[60vh] w-full rounded-lg" />
        ) : (
          /* Sandboxed and same-origin only, like the contract preview: the HTML
             is our renderer's, with a full stylesheet that must not reach the
             app's. `allow-modals` is what lets Print open the print dialog. */
          <iframe
            ref={frame}
            title={tr("Salary Advance Agreement")}
            srcDoc={view.data.html}
            sandbox="allow-same-origin allow-modals"
            className="h-[60vh] w-full rounded-md border bg-white"
          />
        )}
        {error && <ErrorState message={error} />}
      </div>
    </Modal>
  );
}
