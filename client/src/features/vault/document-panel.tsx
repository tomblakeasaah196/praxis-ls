/**
 * The open document, beside the list on a desktop and in a sheet on a phone:
 * the file itself, what it is, where it belongs, its versions, and what can be
 * done with it. Open Record is offered only when the reader may open that
 * record's screen; Upload New Version only with the vault's grants, Remove for
 * whoever may remove documents (the server checks each one).
 */
import * as React from "react";
import { useNavigate } from "react-router-dom";
import i18n, { screenLang, tr, trc, tv } from "@/lib/i18n";
import { dateFmt, dateTimeFmt } from "@/lib/format";
import { useAuth } from "@/app/auth/auth-context";
import { useCan, useCanOpenRoute } from "@/lib/route-access";
import { errMsg, useList, useListPaged, useResource } from "@/lib/use-resource";
import { tenant } from "@/lib/api-client";
import { usePrompt } from "@/components/ui/use-prompt";
import { reference } from "@shared";
import { referenceApi } from "@/lib/reference-api";
import { downloadOriginalDoc, downloadVaultDoc } from "@/lib/vault-file";
import {
  ACTIVITY_LABEL,
  statusWord,
  documentVersions,
  expiryState,
  rowName,
  typeName,
  type ActivityRow,
  type LibraryRow,
} from "@/lib/document-library-api";
import { useToast } from "@/components/ui/toast";
import { Pagination } from "@/components/ui/pagination";
import { Button } from "@/components/ui/button";
import { StatusPill, statusTone, Pill } from "@/components/ui/pill";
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
/**
 * Whether the panel shows a file's activity: the vault administrators (Library
 * `approve`, which the CEO holds by bypass), and the uploader. The server
 * answers the same question (document_vault.controller docActivity); asking
 * anything wider drew a red "Only the vault administrators…" error under every
 * file for the eight roles that hold Library `edit` (audit X-01, 15/12/2026).
 */
export function showsActivity(
  canApprove: boolean,
  userId: string | null | undefined,
  row: Pick<LibraryRow, "uploaded_by">,
): boolean {
  if (canApprove) return true;
  return Boolean(userId && row.uploaded_by && String(userId) === String(row.uploaded_by));
}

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
              <span className="font-medium">{trc(ACTIVITY_LABEL[a.action], "document")}</span>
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

type SignatureLine = {
  signature_id: string;
  document_vault_id?: string | null;
  signer_name?: string | null;
  signer_role?: string | null;
  assurance_words?: string | null;
  status?: string | null;
  signed_at?: string | null;
  verify_code?: string | null;
  revoked_at?: string | null;
  replaced_at?: string | null;
};

/**
 * The signatures on this document (CFG-03, 10/12/2026). The Signatures tab was
 * a lookup by reference; the lookup is now the library's own search, and what
 * it showed is here beside the preview, with its one write, Revoke (`approve`
 * on the vault, as the route is). Signing and the external chain live on the
 * record's own screen.
 */
export function DocumentSignatures({ row }: { row: LibraryRow }) {
  const can = useCan("MOD-64");
  const [prompt, promptDialog] = usePrompt();
  const [failed, setFailed] = React.useState<string | null>(null);
  const ref = row.entity_ref && row.entity_ref.includes(":") ? row.entity_ref : null;
  const { rows, error, reload } = useList<SignatureLine>(
    ref ? `/signatures?entity_ref=${encodeURIComponent(ref)}&lang=${screenLang()}` : null,
  );
  if (!ref || error || !rows) return null;
  // A signature tied to another version of the file is not this file's.
  const mine = rows.filter((s) => !s.document_vault_id || s.document_vault_id === row.doc_id);
  if (!mine.length) return null;

  const revoke = async (s: SignatureLine) => {
    const reason = await prompt({
      title: tr("Revoke This Signature"),
      description: tr("Anyone scanning a printed copy is told it was revoked, and why."),
      label: tr("Reason"),
      placeholder: tr("Signed against the wrong revision"),
      validate: (v) => (v.trim().length < 3 ? tr("At least 3 characters.") : null),
      confirmLabel: tr("Revoke"),
    });
    if (!reason) return;
    setFailed(null);
    try {
      await tenant(`/signatures/${encodeURIComponent(s.signature_id)}/revoke`, {
        method: "POST",
        body: { reason },
      });
      reload();
    } catch (e) {
      setFailed(errMsg(e));
    }
  };

  return (
    <section className="space-y-1">
      <h3 className="text-sm font-semibold">{tr("Signatures")}</h3>
      {failed ? <ErrorState message={failed} /> : null}
      <ul className="divide-y rounded-lg border">
        {mine.map((s) => (
          <li key={s.signature_id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
            <span className="min-w-0">
              <span className="font-medium">{s.signer_name || tr("Signer")}</span>
              {s.signer_role ? <span className="text-muted-foreground"> · {s.signer_role}</span> : null}
              {s.assurance_words ? (
                <span className="block text-xs text-muted-foreground">{s.assurance_words}</span>
              ) : null}
            </span>
            <span className="flex shrink-0 flex-col items-end gap-1 text-xs text-muted-foreground">
              {s.status ? <StatusPill status={statusWord(s.status)} tone={statusTone(s.status)} /> : null}
              <span className="num">{dateTimeFmt(s.signed_at)}</span>
              {s.verify_code ? <span className="num">{s.verify_code}</span> : null}
              {can("approve") && !s.revoked_at && !s.replaced_at ? (
                <Button size="sm" variant="ghost" onClick={() => void revoke(s)}>
                  {tr("Revoke")}
                </Button>
              ) : null}
            </span>
          </li>
        ))}
      </ul>
      {promptDialog}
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
  readAt,
  onNewVersion,
  canRemove,
  onRemove,
  onOpenVersion,
}: {
  row: LibraryRow;
  /** The page a link asked for: its PDF opens there, over the whole screen. */
  readAt?: number | null;
  onNewVersion: (row: LibraryRow) => void;
  /** Whether this reader holds a grant that removes documents; the server checks this one. */
  canRemove: boolean;
  onRemove: (row: LibraryRow) => Promise<unknown>;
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
  const toast = useToast();
  const saveOriginal = () => downloadOriginalDoc(row.doc_id, row.download_name).catch((e) => toast.error(errMsg(e)));

  // Copied there as a draft: nothing leaves Documents until it is published (reference.service fromDocument).
  const [moving, setMoving] = React.useState(false);
  const moveToReference = async () => {
    setMoving(true);
    try {
      const made = await referenceApi.fromDocument(row.doc_id);
      navigate(`/library/learning?focus=${encodeURIComponent(made.document_id)}&edit=1`);
    } catch (e) {
      toast.error(errMsg(e));
      setMoving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <h2 className="text-base font-semibold leading-snug">{name}</h2>
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          {row.status ? <StatusPill status={statusWord(row.status)} tone={statusTone(row.status)} /> : null}
          {row.signed ? <Pill tone="ok">{tr("Signed")}</Pill> : null}
          <ExpiryPill expires={row.expires} />
          {row.type_label ? <span>{typeName(row)}</span> : null}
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
        {!mail && !archived && !row.signed && can("create") ? (
          <Button size="sm" variant="outline" onClick={() => onNewVersion(row)}>
            {tr("Upload New Version")}
          </Button>
        ) : null}
        {canRemove && can("create") && reference.mayMove(row) ? (
          <Button size="sm" variant="outline" loading={moving} onClick={() => void moveToReference()}>
            {tr("Move to Learning")}
          </Button>
        ) : null}
        {canRemove ? (
          <Button size="sm" variant="ghost" onClick={() => onRemove(row)}>
            {tr("Remove")}
          </Button>
        ) : null}
      </div>

      <VaultPreviewBody
        docId={row.doc_id}
        title={name}
        className="h-[55vh]"
        filename={row.download_name}
        readAt={readAt}
        linkTo={archived || mail ? undefined : (n) => `/library/documents?focus=${row.doc_id}&page=${n}`}
      />

      {row.signed ? <DocumentSignatures row={row} /> : null}

      <dl className="divide-y rounded-lg border px-3">
        <Detail label={mail ? tr("Mail Subject") : tr("Belongs To")}>{row.belongs_to}</Detail>
        <Detail label={tr("Number")}>{row.number}</Detail>
        <Detail label={tr("File Name")}>{row.original_name}</Detail>
        <Detail label={tr("Added")}>{dateFmt(row.created_at)}</Detail>
        <Detail label={tr("Added By")}>{row.uploaded_by_name}</Detail>
        <Detail label={tr("Expiry Date")}>{row.expires ? dateFmt(row.expires) : null}</Detail>
        <Detail label={tr("Tags")}>{row.tags && row.tags.length ? row.tags.join(", ") : null}</Detail>
        <Detail label={tr("Original File")}>
          {row.original_until ? (
            <Button size="sm" variant="ghost" onClick={() => void saveOriginal()}>
              {tv("Download, kept until {{date}}", { date: dateFmt(row.original_until) })}
            </Button>
          ) : null}
        </Detail>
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
                    {tv("Version {{n}}", { n: v.version_no })}
                    {v.doc_id === row.doc_id ? ` · ${trc("Open", "version")}` : ""}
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

      {showsActivity(can("approve"), user?.user_id, row) ? (
        <DocumentActivity docId={row.doc_id} />
      ) : null}
    </div>
  );
}
