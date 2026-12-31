/**
 * The salary advance agreement, on screen (B-08, B-09; CEO demo 3 Dec 2026).
 *
 * ── WHY "READ THE FULL AGREEMENT" TOOK SEVERAL CLICKS ──────────────────────
 *
 * The button downloaded the PDF. Every PDF was a headless browser launched on
 * the server, so each click was seconds of nothing on the screen; the button
 * stayed live, so people clicked again and queued another render; and what
 * finally arrived was a file in the Downloads folder, not the agreement on the
 * screen. HR's Agreement button was worse: it opened a window AFTER the fetch,
 * and a render slower than the browser's allowance for a click-opened window
 * was silently popup-blocked.
 *
 * So reading is a dialog that opens on the click, with an empty sheet while the
 * agreement comes, and shows its real pages (`DocumentPreview`): what is read is
 * what prints and what downloads. It was the PDF's HTML in a frame until
 * 22/12/2026, when a PDF took seconds; it takes a fraction of one since the
 * server keeps its browser warm (services/print-browser.js). Download shows it
 * is working and cannot be pressed twice.
 *
 * ── WHICH LANGUAGE ─────────────────────────────────────────────────────────
 *
 * It opens in the reader's own language, or the signed one once signed
 * (`agreement-language.ts`). English or French (never both, LNG-01) is one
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
import { ErrorState } from "@/components/ui/states";
import { DocumentPreview } from "@/components/document-preview";
import { RecordDetails } from "@/components/record-details";
import type { PdfPagesHandle } from "@/components/pdf-pages";
import { errMsg } from "@/lib/use-resource";
import * as hrApi from "@/lib/hr-api";
import { usePaperLanguage } from "@/lib/paper-languages";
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
  const { only } = usePaperLanguage("SALARY_ADVANCE_AGREEMENT");
  const pages = React.useRef<PdfPagesHandle>(null);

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

  const signed = request.signed_language || null;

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
          <Button type="button" variant="outline" onClick={() => void pages.current?.print()}>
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
          {/* One language for the company's staff papers: no other printing to offer. */}
          {!only && (
            <Segmented
              label={tr("Agreement Language")}
              value={lang}
              onChange={setLang}
              options={[
                { value: "en", label: tr("English") },
                { value: "fr", label: tr("French") },
              ]}
            />
          )}
          {signed && <Pill tone="ok">{signed === "fr" ? tr("Signed in French") : tr("Signed in English")}</Pill>}
        </div>
        <DocumentPreview
          ref={pages}
          title={tr("Salary Advance Agreement")}
          stamp={`${id}:${lang}`}
          load={(signal) => hrApi.advanceAgreementPages(id, lang, scope, signal)}
          className="h-[62vh]"
        />
        {scope === "hr" && <RecordDetails kind="salary_advance_request" id={id} readWith={request} />}
        {error && <ErrorState message={error} />}
      </div>
    </Modal>
  );
}
