/**
 * "Download Report" (OPS-3): the whole story of a file as one PDF, once its work
 * is over. The person says who will read it, because the two are not the same
 * paper: ours holds the internal notes, the client's only what their portal shows.
 */
import * as React from "react";
import { Button } from "@/components/ui/button";
import { DropdownItem, DropdownLabel, DropdownMenu } from "@/components/ui/dropdown-menu";
import { DownloadIcon } from "@/components/ui/icons";
import { useToast } from "@/components/ui/toast";
import { tr } from "@/lib/i18n";
import * as api from "@/lib/operations-api";
import { useCanUseModule } from "@/lib/route-access";
import { errMsg } from "@/lib/use-resource";

type Reader = "us" | "client";

export function FileReportButton({
  file,
}: {
  file: { dossier_id: string; ref: string; client_id?: string | null };
}) {
  // The report prints the team's notes and the client's questions, which are the milestones' to show.
  const mayRead = useCanUseModule("MOD-31");
  const holdsInbox = useCanUseModule("MOD-64C");
  const toast = useToast();
  const [making, setMaking] = React.useState(false);
  if (!mayRead) return null;

  const download = async (reader: Reader) => {
    setMaking(true);
    try {
      await api.downloadFileReport(file, reader);
    } catch (err) {
      toast.error(errMsg(err));
    } finally {
      setMaking(false);
    }
  };
  const choice = (name: string, holds: string) => (
    <span className="min-w-0">
      <span className="block font-medium text-foreground">{name}</span>
      <span className="block text-xs">{holds}</span>
    </span>
  );

  return (
    <DropdownMenu
      label={tr("Who is this report for?")}
      trigger={
        <Button size="sm" variant="outline" loading={making}>
          <DownloadIcon className="h-4 w-4" />
          {tr("Download Report")}
        </Button>
      }
    >
      <DropdownItem onSelect={() => void download("us")}>{choice(tr("For Us"), tr("Everything, with our internal notes"))}</DropdownItem>
      {file.client_id && (
        <DropdownItem onSelect={() => void download("client")}>
          {choice(tr("For the Client"), tr("Only what the client may see"))}
        </DropdownItem>
      )}
      {!holdsInbox && (
        <DropdownLabel className="text-xs text-muted-foreground">
          {tr("Without the Client Inbox messages: you do not have access to them.")}
        </DropdownLabel>
      )}
    </DropdownMenu>
  );
}
