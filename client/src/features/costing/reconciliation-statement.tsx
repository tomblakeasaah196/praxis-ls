/**
 * The statement of a reconciliation: what View opens on it (owner, 31/12/2026:
 * every paper is viewed the same way). The paper as it prints, and the same
 * figures in Excel for whoever checks the sums.
 */
import * as React from "react";
import { PdfPages } from "@/components/pdf-pages";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { DownloadIcon } from "@/components/ui/icons";
import { ErrorState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import * as api from "@/lib/costing-api";
import { tr } from "@/lib/i18n";
import { saveBlob } from "@/lib/save-blob";
import { errMsg } from "@/lib/use-resource";

export function StatementWindow({
  dossierId,
  dossierLabel,
  revision,
  onClose,
}: {
  dossierId: string;
  dossierLabel: string | null;
  revision: number;
  onClose: () => void;
}) {
  const toast = useToast();
  const [pdf, setPdf] = React.useState<Blob | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => {
    const ctl = new AbortController();
    setPdf(null);
    setError(null);
    api
      .fetchReconStatement(dossierId, ctl.signal)
      .then(setPdf)
      .catch((e) => {
        if (!ctl.signal.aborted) setError(errMsg(e));
      });
    return () => ctl.abort();
  }, [dossierId]);
  const name = `reconciliation-${(dossierLabel || "file").replace(/[^A-Za-z0-9._-]+/g, "-")}-r${revision}`;
  const title = tr("Reconciliation Statement");

  async function excel() {
    setBusy(true);
    try {
      await api.downloadReconStatement(dossierId, `${name}.xlsx`);
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      size="wide"
      onClose={onClose}
      title={title}
      footer={
        <>
          <Button variant="outline" icon={<DownloadIcon width={16} height={16} />} loading={busy} onClick={() => void excel()}>
            {tr("Download Excel")}
          </Button>
          <Button variant="outline" icon={<DownloadIcon width={16} height={16} />} disabled={!pdf} onClick={() => pdf && saveBlob(pdf, `${name}.pdf`)}>
            {tr("Download PDF")}
          </Button>
        </>
      }
    >
      {error ? <ErrorState message={error} /> : <PdfPages blob={pdf} title={title} className="h-[70dvh]" />}
    </Dialog>
  );
}
