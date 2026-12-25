/**
 * Control › Overview: the one overview of the whole Control section (CFG-05,
 * 10/12/2026).
 *
 * Four figures, in the owner's order (approvals waiting first: what needs
 * someone to act comes before what is merely counted), then the latest
 * documents. It is meant to fit a laptop screen without scrolling, so it has
 * no second row of tiles and no third panel. The Vault overview it replaced
 * carried a signature telemetry row and the Verification Portal block; both
 * went (CFG-06). The public /verify page is untouched.
 *
 * EACH FIGURE ASKS FOR ITS OWN GRANT. A tile is drawn, and its figure fetched,
 * only for someone who can open the tab it counts (route-access): approvals on
 * MOD-67, flags on MOD-65, documents on MOD-64, AI spend on MOD-70 and only
 * while AI is on for the tenant. A tile opens the tab it counts.
 */
import * as React from "react";
import { useNavigate } from "react-router-dom";
import { pageShell } from "@/lib/layout";
import { tr, tv } from "@/lib/i18n";
import { num, dateFmt } from "@/lib/format";
import { PageHeader } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { Panel } from "@/components/ui/panel";
import { Button } from "@/components/ui/button";
import { StatusPill, type Tone } from "@/components/ui/pill";
import { useList, useListPaged, useResource } from "@/lib/use-resource";
import { useCanOpenRoute } from "@/lib/route-access";
import { useAiEnabled } from "@/components/ai-actions";
import { libraryTiles, rowName, statusWord, typeName, type LibraryRow } from "@/lib/document-library-api";
import * as aiApi from "@/lib/ai-governance-api";
import {
  VaultPreviewDialog,
  type VaultPreviewDocument,
} from "@/components/vault-preview-dialog";
import { cfa } from "@/features/ai-control/money";

type Flag = { flag_id: string; resolved_at?: string | null };

const docTone = (s?: string | null): Tone => {
  const u = String(s || "").toUpperCase();
  if (u === "VERIFIED") return "ok";
  if (u === "REJECTED") return "bad";
  if (u === "ARCHIVED") return "mute";
  return "warn";
};

/** A figure, or a dash when its read failed (a refusal is not an error here). */
const shown = (error: unknown, value: number | null | undefined) =>
  error ? "-" : value === null || value === undefined ? "…" : num(value);

export function ControlOverview() {
  const navigate = useNavigate();
  const canOpen = useCanOpenRoute();
  const aiEnabled = useAiEnabled();
  const showApprovals = canOpen("/control/approvals");
  const showFlags = canOpen("/control/compliance-flags");
  const showDocs = canOpen("/library/documents");
  const showAi = aiEnabled && canOpen("/control/ai");

  const approvals = useList(showApprovals ? "/approvals?status=PENDING" : null);
  const flags = useList<Flag>(showFlags ? "/compliance" : null);
  const tiles = useResource(
    () => (showDocs ? libraryTiles("documents") : Promise.resolve(null)),
    [showDocs],
  );
  const ai = useResource(
    () => (showAi ? aiApi.getOverview() : Promise.resolve(null)),
    [showAi],
  );
  const recent = useListPaged<LibraryRow>(showDocs ? "/documents" : null, {
    page: 0,
    pageSize: 6,
    tab: "documents",
    recent: "1",
  });
  const [preview, setPreview] = React.useState<VaultPreviewDocument | null>(null);

  const openFlags = flags.rows ? flags.rows.filter((f) => !f.resolved_at).length : null;
  const budget = ai.data?.budget;

  return (
    <section className={pageShell.wide}>
      <PageHeader
        eyebrow={<HubCrumb area="Control" to="/control" />}
        title={tr("Overview")}
        description={tr(
          "Approvals waiting for a decision, compliance flags still open, the documents in the Library and what Praxis AI cost this month. Each figure opens the tab it counts.",
        )}
      />
      <HubTabs />

      <KpiRow>
        {showApprovals && (
          <KpiTile
            label={tr("Approvals Waiting")}
            value={shown(approvals.error, approvals.rows?.length)}
            tone={approvals.rows?.length ? "warn" : "accent"}
            onClick={() => navigate("/control/approvals")}
          />
        )}
        {showFlags && (
          <KpiTile
            label={tr("Open Compliance Flags")}
            value={shown(flags.error, openFlags)}
            tone={openFlags ? "bad" : "accent"}
            onClick={() => navigate("/control/compliance-flags")}
          />
        )}
        {showDocs && (
          <KpiTile
            label={tr("Documents")}
            value={shown(tiles.error, tiles.data?.all)}
            hint={
              tiles.data
                ? tv("{{n}} this month", { n: num(tiles.data.this_month) })
                : undefined
            }
            onClick={() => navigate("/library/documents")}
          />
        )}
        {showAi && (
          <KpiTile
            label={tr("AI Spend This Month")}
            value={ai.error ? "-" : budget ? cfa(budget.spent_xaf) : "…"}
            hint={
              budget
                ? budget.cap_xaf === null
                  ? tr("No limit")
                  : tv("of {{amount}}", { amount: cfa(budget.cap_xaf) })
                : undefined
            }
            tone={budget?.state === "BLOCK" ? "bad" : budget?.state === "WARN" ? "warn" : "accent"}
            onClick={() => navigate("/control/ai")}
          />
        )}
      </KpiRow>

      {showDocs && (
        <Panel
          className="min-w-0"
          title={tr("Recent Documents")}
          action={
            <Button size="sm" variant="outline" onClick={() => navigate("/library/documents")}>
              {tr("Open Library")}
            </Button>
          }
        >
          {recent.error ? (
            <span className="micro">{tr("The documents could not be read.")}</span>
          ) : recent.rows === null ? (
            <span className="micro">{tr("Loading…")}</span>
          ) : recent.rows.length === 0 ? (
            <span className="micro">{tr("Nothing uploaded yet.")}</span>
          ) : (
            <ul className="space-y-2 text-sm">
              {recent.rows.map((d) => {
                const name = rowName(d, typeName(d) || tr("Document"));
                return (
                  <li
                    key={d.doc_id}
                    className="flex items-center justify-between gap-3 border-b border-border pb-2 last:border-0"
                  >
                    <button
                      type="button"
                      className="flex min-w-0 flex-1 items-center gap-2 text-left hover:text-primary-ink"
                      onClick={() =>
                        setPreview({ doc_id: d.doc_id, title: name, filename: d.download_name })
                      }
                    >
                      <StatusPill status={statusWord(d.status || "PENDING")} tone={docTone(d.status)} />
                      <span className="min-w-0 truncate text-foreground">{name}</span>
                    </button>
                    <span className="num shrink-0 text-muted-foreground">
                      {dateFmt(d.created_at)}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>
      )}

      <VaultPreviewDialog document={preview} onClose={() => setPreview(null)} />
    </section>
  );
}
