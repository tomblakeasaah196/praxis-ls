/**
 * The versions of a paper before this one. A paper of the file that the client
 * has signed is not changed, it is replaced (owner decision, 26/12/2026): its
 * padlock makes it a draft again as its next version, with its number, and what
 * was signed is kept. Here because the transit order and the delivery note list
 * them in the same words.
 */
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import { VaultPreviewDialog, type VaultPreviewDocument } from "@/components/vault-preview-dialog";
import { dateTimeFmt } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";
import type { PaperVersions } from "@/lib/operations-api";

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
