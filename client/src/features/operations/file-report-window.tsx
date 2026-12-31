/**
 * The report of a file (OPS-3): its whole story as one PDF, once its work is
 * over, and what View opens on an operations file. The reader says who it is
 * for, because the two are not the same paper: ours holds the internal notes,
 * the client's only what their portal shows.
 */
import * as React from "react";
import { PdfPages } from "@/components/pdf-pages";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { DownloadIcon } from "@/components/ui/icons";
import { Segmented } from "@/components/ui/segmented";
import { ErrorState } from "@/components/ui/states";
import { tr, tv } from "@/lib/i18n";
import * as api from "@/lib/operations-api";
import { useCanUseModule } from "@/lib/route-access";
import { saveBlob } from "@/lib/save-blob";
import { errMsg } from "@/lib/use-resource";

export function FileReportWindow({
  file,
  onClose,
}: {
  file: { dossier_id: string; ref: string; client_id?: string | null };
  onClose: () => void;
}) {
  const holdsInbox = useCanUseModule("MOD-64C");
  const [reader, setReader] = React.useState<api.ReportReader>("us");
  const [pdf, setPdf] = React.useState<Blob | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const { dossier_id: fileId } = file;
  React.useEffect(() => {
    const ctl = new AbortController();
    setPdf(null);
    setError(null);
    api
      .fetchFileReport(fileId, reader, ctl.signal)
      .then(setPdf)
      .catch((e) => {
        if (!ctl.signal.aborted) setError(errMsg(e));
      });
    return () => ctl.abort();
  }, [fileId, reader]);
  const title = tv("Report of {{ref}}", { ref: file.ref });

  return (
    <Dialog
      open
      size="wide"
      onClose={onClose}
      title={title}
      headerRight={
        file.client_id ? (
          <Segmented<api.ReportReader>
            label={tr("Who is this report for?")}
            value={reader}
            onChange={setReader}
            options={[
              { value: "us", label: tr("For Us") },
              { value: "client", label: tr("For the Client") },
            ]}
          />
        ) : undefined
      }
      footer={
        <Button variant="outline" icon={<DownloadIcon width={16} height={16} />} disabled={!pdf} onClick={() => pdf && saveBlob(pdf, api.fileReportName(file.ref, reader))}>
          {tr("Download")}
        </Button>
      }
    >
      <p className="mb-3 text-sm text-muted-foreground">
        {reader === "us" ? tr("Everything, with our internal notes") : tr("Only what the client may see")}
        {!holdsInbox && <span className="block">{tr("Without the Client Inbox messages: you do not have access to them.")}</span>}
      </p>
      {error ? <ErrorState message={error} /> : <PdfPages blob={pdf} title={title} className="h-[70dvh]" />}
    </Dialog>
  );
}
