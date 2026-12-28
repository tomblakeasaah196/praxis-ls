/** The package as it would leave today, page by page (BIL-05): the invoice, the tick-back list, then every ticked bill. */
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { DownloadIcon } from "@/components/ui/icons";
import { Segmented } from "@/components/ui/segmented";
import { ErrorState } from "@/components/ui/states";
import { PdfPages } from "@/components/pdf-pages";
import { currentLocale, tr } from "@/lib/i18n";
import { fetchInvoicePackagePdf } from "@/lib/invoice-package-api";
import { saveBlob } from "@/lib/vault-file";
import { packageRefusal } from "./invoice-bills-data";

type Lang = "en" | "fr";

export function InvoicePackagePreview({ invoiceId, title, onClose }: { invoiceId: string; title: string; onClose: () => void }) {
  const [lang, setLang] = React.useState<Lang>(currentLocale().startsWith("fr") ? "fr" : "en");
  const [pdf, setPdf] = React.useState<Blob | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  React.useEffect(() => {
    const ctl = new AbortController();
    setPdf(null);
    setError(null);
    fetchInvoicePackagePdf(invoiceId, lang, ctl.signal)
      .then(setPdf)
      .catch((e) => {
        if (!ctl.signal.aborted) setError(packageRefusal(e));
      });
    return () => ctl.abort();
  }, [invoiceId, lang]);

  return (
    <Dialog
      open
      size="wide"
      onClose={onClose}
      title={tr("Preview the Package")}
      headerRight={
        <Segmented<Lang>
          label={tr("Document Language")}
          value={lang}
          onChange={setLang}
          options={[
            { value: "en", label: "EN" },
            { value: "fr", label: "FR" },
          ]}
        />
      }
      footer={
        <Button variant="outline" icon={<DownloadIcon width={16} height={16} />} disabled={!pdf} onClick={() => pdf && saveBlob(pdf, `${title}.pdf`)}>
          {tr("Download")}
        </Button>
      }
    >
      {error ? <ErrorState message={error} /> : <PdfPages blob={pdf} title={title} className="h-[70dvh]" />}
    </Dialog>
  );
}
