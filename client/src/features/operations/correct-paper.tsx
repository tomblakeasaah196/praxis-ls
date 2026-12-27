/**
 * Correct This Paper: a paper of the file that has gone out is not changed, it
 * is replaced (owner decision, 26/12/2026). It goes back to draft as its next
 * version, with its number; what was signed is kept, and its check page says
 * which version took its place, and when.
 *
 * Here because the transit order and the delivery note say it in the same
 * words: the button that stands where Edit was, the window, and the list of
 * the versions before.
 */
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import { VaultPreviewDialog, type VaultPreviewDocument } from "@/components/vault-preview-dialog";
import { dateTimeFmt } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";
import type { PaperVersions } from "@/lib/operations-api";
import { AskDialog } from "./ask-dialog";

export function CorrectPaperDialog({
  paper,
  act,
  onDone,
  onClose,
}: {
  paper?: PaperVersions | null;
  act: (reason: string) => Promise<unknown>;
  onDone: () => void;
  onClose: () => void;
}) {
  return (
    <AskDialog
      title={tr("Correct This Paper")}
      body={
        paper?.signed
          ? tv("It goes back to draft as version {{n}}, with the same number, and everybody signs it again. The signed version is kept, and its check page says it was replaced.", { n: String(paper.version + 1) })
          : tr("It goes back to draft with the same number, so you can change it. If it is out for signature, that request is cancelled.")
      }
      label={tr("What Is Being Corrected")}
      placeholder={tr("e.g. The port of loading was wrong")}
      confirmLabel={tr("Correct This Paper")}
      act={act}
      onDone={onDone}
      onClose={onClose}
    />
  );
}

/** The versions before this one: why each was corrected, by whom, and its signed file. */
export function EarlierVersions({ paper }: { paper?: PaperVersions | null }) {
  const [preview, setPreview] = React.useState<VaultPreviewDocument | null>(null);
  const earlier = paper?.earlier || [];
  if (!earlier.length) return null;
  return (
    <Panel title={tr("Earlier Versions")}>
      <ul className="divide-y divide-border/60">
        {earlier.map((v) => {
          const name = tv("Version {{n}}", { n: String(v.version_no) });
          return (
            <li key={v.version_no} className="flex flex-wrap items-center justify-between gap-3 py-2 text-sm">
              <span className="min-w-0">
                <span className="font-medium">{name}</span>
                <span className="block text-muted-foreground">
                  {[tv("Replaced {{date}}", { date: dateTimeFmt(v.replaced_at) }), v.replaced_by_name, v.reason].filter(Boolean).join(" · ")}
                </span>
              </span>
              {v.doc_id ? (
                <Button size="sm" variant="outline" onClick={() => setPreview({ doc_id: v.doc_id as string, title: name })}>
                  {tr("View Signed File")}
                </Button>
              ) : null}
            </li>
          );
        })}
      </ul>
      <VaultPreviewDialog document={preview} onClose={() => setPreview(null)} />
    </Panel>
  );
}
