/**
 * The open document, beside the list on a desktop and in a sheet on a phone:
 * the file itself, what it is, where it belongs, its versions, and what can be
 * done with it. Open Record is offered only when the reader may open that
 * record's screen; Upload New Version and Archive only with the vault's grants.
 */
import * as React from "react";
import { useNavigate } from "react-router-dom";
import i18n, { tr } from "@/lib/i18n";
import { dateFmt, dateTimeFmt } from "@/lib/format";
import { useAuth } from "@/app/auth/auth-context";
import { useCan, useCanOpenRoute } from "@/lib/route-access";
import { useListPaged, useResource } from "@/lib/use-resource";
import { downloadVaultDoc } from "@/lib/vault-file";
import {
  ACTIVITY_LABEL,
  documentVersions,
  expiryState,
  rowName,
  type ActivityRow,
  type LibraryRow,
} from "@/lib/document-library-api";
import { Pagination } from "@/components/ui/pagination";
import { Button } from "@/components/ui/button";
import { StatusPill, Pill } from "@/components/ui/pill";
import { ErrorState, LoadingRow } from "@/components/ui/states";
import { VaultPreviewBody } from "@/components/vault-preview-dialog";

const areaLabel = (r: LibraryRow) =>
  String((i18n.language?.startsWith("fr") ? r.area_label_fr : r.area_label) ?? "");

/** Expired or Expiring Soon, beside the status, when the file has an expiry. */
export function ExpiryPill({ expires }: { expires: string | null | undefined }) {
  const state = expiryState(expires);
  if (state === "expired") return <Pill tone="bad">{tr("Expired")}</Pill>;
  if (state === "soon") return <Pill tone="warn">{tr("Expiring Soon")}</Pill>;
  return null;
}

/** Who opened, downloaded, uploaded or archived this file, 25 at a time. */
function DocumentActivity({ docId }: { docId: string }) {
  const [page, setPage] = React.useState(0);
  const lines = useListPaged<ActivityRow>(`/documents/${encodeURIComponent(docId)}/activity`, { page, pageSize: 25 });
  if (lines.error) return <ErrorState message={lines.error} />;
  if (lines.rows === null) return <LoadingRow label={tr("Loading…")} />;
  if (!lines.rows.length) return null;
  return (
    <section className="space-y-1">
      <h3 className="text-sm font-semibold">{tr("Activity")}</h3>
      <ul className="divide-y rounded-lg border">
        {lines.rows.map((a) => (
          <li key={a.activity_id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
            <span className="min-w-0 truncate">
              <span className="font-medium">{tr(ACTIVITY_LABEL[a.action])}</span>
              {a.user_name ? ` · ${a.user_name}` : ""}
            </span>
            <span className="shrink-0 text-xs text-muted-foreground">{dateTimeFmt(a.created_at)}</span>
          </li>
        ))}
      </ul>
      <Pagination page={page} pageSize={25} total={lines.total} onPageChange={setPage} />
    </section>
  );
}

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  if (children === null || children === undefined || children === "") return null;
  return (
    <div className="flex items-baseline justify-between gap-3 py-1.5 text-sm">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-right">{children}</dd>
    </div>
  );
}

export function DocumentPanel({
  row,
  onNewVersion,
  onArchive,
  onOpenVersion,
}: {
  row: LibraryRow;
  onNewVersion: (row: LibraryRow) => void;
  onArchive: (row: LibraryRow) => Promise<unknown>;
  onOpenVersion: (docId: string) => void;
}) {
  const can = useCan("MOD-64");
  const { user } = useAuth();
  const canOpen = useCanOpenRoute();
  const navigate = useNavigate();
  const versions = useResource(() => documentVersions(row.doc_id), [row.doc_id]);
  const archived = String(row.status ?? "").toUpperCase() === "ARCHIVED";
  const mail = row.category === "mail";
  const name = rowName(row, tr("Document"));
  const recordPath = row.record_url ? row.record_url.split("?")[0] : null;

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <h2 className="text-base font-semibold leading-snug">{name}</h2>
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          {row.status ? <StatusPill status={row.status} /> : null}
          {row.signed ? <Pill tone="ok">{tr("Signed")}</Pill> : null}
          <ExpiryPill expires={row.expires} />
          {row.type_label ? <span>{row.type_label}</span> : null}
          {!mail && row.area_label ? <span>· {areaLabel(row)}</span> : null}
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={() => downloadVaultDoc(row.doc_id, row.download_name)}>
          {tr("Download")}
        </Button>
        {row.record_url && recordPath && canOpen(recordPath) ? (
          <Button size="sm" variant="outline" onClick={() => navigate(row.record_url as string)}>
            {tr("Open Record")}
          </Button>
        ) : null}
        {!mail && !archived && can("create") ? (
          <Button size="sm" variant="outline" onClick={() => onNewVersion(row)}>
            {tr("Upload New Version")}
          </Button>
        ) : null}
        {!archived && can("delete") ? (
          <Button size="sm" variant="ghost" onClick={() => onArchive(row)}>
            {tr("Archive")}
          </Button>
        ) : null}
      </div>

      <VaultPreviewBody docId={row.doc_id} title={name} className="h-[55vh]" />

      <dl className="divide-y rounded-lg border px-3">
        <Detail label={mail ? tr("Mail Subject") : tr("Belongs To")}>{row.belongs_to}</Detail>
        <Detail label={tr("Number")}>{row.number}</Detail>
        <Detail label={tr("File Name")}>{row.original_name}</Detail>
        <Detail label={tr("Added")}>{dateFmt(row.created_at)}</Detail>
        <Detail label={tr("Added By")}>{row.uploaded_by_name}</Detail>
        <Detail label={tr("Expiry Date")}>{row.expires ? dateFmt(row.expires) : null}</Detail>
        <Detail label={tr("Tags")}>{row.tags && row.tags.length ? row.tags.join(", ") : null}</Detail>
        <Detail label={tr("Version")}>{row.version_no ? String(row.version_no) : null}</Detail>
      </dl>

      {versions.error ? (
        <ErrorState message={versions.error} />
      ) : versions.data === null || versions.data === undefined ? (
        <LoadingRow label={tr("Loading…")} />
      ) : versions.data.length > 1 ? (
        <section className="space-y-1">
          <h3 className="text-sm font-semibold">{tr("Versions")}</h3>
          <ul className="divide-y rounded-lg border">
            {versions.data.map((v) => (
              <li key={v.doc_id}>
                <button
                  type="button"
                  onClick={() => onOpenVersion(v.doc_id)}
                  className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-muted"
                  aria-current={v.doc_id === row.doc_id ? "true" : undefined}
                >
                  <span className="font-medium">
                    {tr("Version")} {v.version_no}
                    {v.doc_id === row.doc_id ? ` · ${tr("Open")}` : ""}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {dateFmt(v.created_at)}
                    {v.uploaded_by_name ? ` · ${v.uploaded_by_name}` : ""}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {/* The vault administrators, the CEO and the uploader; the server
          answers the same question (document_vault.controller docActivity). */}
      {can("edit") || (user && row.uploaded_by && user.user_id === row.uploaded_by) ? (
        <DocumentActivity docId={row.doc_id} />
      ) : null}
    </div>
  );
}
