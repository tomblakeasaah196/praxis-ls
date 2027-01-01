/**
 * The copy a client signed by hand and sent back from the signing page (SIG-27),
 * waiting for one of us: open it, then confirm it or say what is wrong with it.
 *
 * It stands on the paper itself, where the alert leads. Nothing is signed until
 * it is confirmed: the link proves who sent it, not what is on it.
 */
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { useConfirm } from "@/components/ui/use-confirm";
import { usePrompt } from "@/components/ui/use-prompt";
import { ErrorState } from "@/components/ui/states";
import { VaultPreviewDialog, type VaultPreviewDocument } from "@/components/vault-preview-dialog";
import { tenant } from "@/lib/api-client";
import { dateTimeFmt } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";
import { useCan } from "@/lib/route-access";
import { errMsg, useList } from "@/lib/use-resource";

export type ReturnedCopy = { ingest_id: string; name: string; files: { doc_id: string; name: string | null; at: string }[] };

/** The papers that print what the client wrote on them: the same list as `takesComments` on the server. */
const takesComments = (entityRef: string) => entityRef.startsWith("delivery_note:");

/** On a paper's own page: the copy that waits, when there is one. `asked` is whether the client was asked to sign it. */
export function ReturnedCopyOnRecord({ entityRef, asked, onChanged }: { entityRef: string; asked: boolean; onChanged: () => void }) {
  const { rows, reload } = useList(asked ? `/signature-requests?entity_ref=${encodeURIComponent(entityRef)}` : null);
  const copy = (rows || []).map((r) => r.returned_copy as ReturnedCopy | null).find(Boolean);
  if (!copy) return null;
  return (
    <ReturnedCopyCard
      entityRef={entityRef}
      copy={copy}
      onDone={() => {
        reload();
        onChanged();
      }}
    />
  );
}

export function ReturnedCopyCard({ entityRef, copy, onDone }: { entityRef: string; copy: ReturnedCopy; onDone: () => void }) {
  // The right that asks for the signature answers its copy (signature_wet.routes.js).
  const can = useCan("MOD-64");
  const [confirm, confirmDialog] = useConfirm();
  const [prompt, promptDialog] = usePrompt();
  const [preview, setPreview] = React.useState<VaultPreviewDocument | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [failed, setFailed] = React.useState<string | null>(null);

  const send = async (path: "confirm" | "refuse", body: Record<string, string>) => {
    setBusy(true);
    setFailed(null);
    try {
      await tenant(`/signatures/copies/${encodeURIComponent(copy.ingest_id)}/${path}`, { method: "POST", body });
      onDone();
    } catch (e) {
      setFailed(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  const accept = async () => {
    const title = tr("Confirm the signed copy?");
    const body = tv("The document becomes signed by {{name}}. Check the signature and the stamp first.", { name: copy.name });
    if (!takesComments(entityRef)) {
      if (await confirm({ title, body, confirmLabel: tr("Confirm the Signed Copy") })) await send("confirm", {});
      return;
    }
    const comments = await prompt({
      title,
      description: body,
      label: tr("Comments Written on It"),
      hint: tr("Copy any remark on missing or damaged goods. It is printed on the document."),
      multiline: true,
      optional: true,
      confirmLabel: tr("Confirm the Signed Copy"),
      validate: (v) => (v.length > 1000 ? tr("Keep it under 1,000 characters.") : null),
    });
    if (comments !== null) await send("confirm", comments ? { comments } : {});
  };

  const refuse = async () => {
    const reason = await prompt({
      title: tr("Refuse this copy?"),
      description: tv("{{name}} gets an email with your reason and a new link to send another copy.", { name: copy.name }),
      label: tr("What Is Wrong With It"),
      placeholder: tr("e.g. The stamp is missing"),
      multiline: true,
      confirmLabel: tr("Refuse the Copy"),
      validate: (v) => (v.trim().length < 3 ? tr("Say what is wrong with it.") : v.length > 400 ? tr("Keep it under 400 characters.") : null),
    });
    if (reason) await send("refuse", { reason });
  };

  return (
    <Callout tone="info" title={tv("{{name}} sent back the signed copy.", { name: copy.name })}>
      {confirmDialog}
      {promptDialog}
      <VaultPreviewDialog document={preview} onClose={() => setPreview(null)} />
      <p>{tr("Open it, check the signature and the stamp, then confirm it.")}</p>
      <ul className="mt-2 space-y-1">
        {copy.files.map((f, i) => {
          const name = f.name || tv("Page {{n}}", { n: String(i + 1) });
          return (
            <li key={f.doc_id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <Button size="sm" variant="outline" aria-label={tv("View {{name}}", { name })} onClick={() => setPreview({ doc_id: f.doc_id, title: name, filename: f.name })}>
                {tr("View")}
              </Button>
              <span className="min-w-0 flex-1 basis-40 truncate">{name}</span>
              <span className="text-muted-foreground">{dateTimeFmt(f.at)}</span>
            </li>
          );
        })}
      </ul>
      {failed ? <ErrorState message={failed} /> : null}
      {can("create") ? (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button size="sm" loading={busy} onClick={() => void accept()}>
            {tr("Confirm the Signed Copy")}
          </Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void refuse()}>
            {tr("Refuse the Copy")}
          </Button>
        </div>
      ) : null}
    </Callout>
  );
}
