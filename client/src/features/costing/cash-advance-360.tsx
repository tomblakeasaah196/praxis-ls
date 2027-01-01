/**
 * One cash advance, on its own page: who holds it, what is accounted for, what
 * is still open, and what can be done about it (owner, 31/12/2026).
 *
 * It was a window over the list. The list now opens this page on a desktop and a
 * sheet on a phone, and My Requests opens the same record through the holder's
 * own routes (`port`, TRX-72).
 *
 * ── WHO MAY DO WHAT ─────────────────────────────────────────────────────────
 *
 * The server says what the state allows (`next`, the same table it refuses by),
 * and the grants say who: a receipt, returned cash and a query are `edit`, a
 * write-off and an un-age are `approve` (regie.routes.js). The holder declares a
 * receipt or returned cash, and nothing else.
 *
 * Cash taken for an operations file is accounted for on that file's
 * reconciliation, line by line: that is the main button for whoever may write
 * there, and a receipt on its own goes behind the dots.
 */
import * as React from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Record360Page } from "@/components/record-360";
import { RecordDetails } from "@/components/record-details";
import { AccessLink } from "@/components/ui/access-link";
import { Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { RecordSheet, SHEET_ACTIONS } from "@/components/ui/record-sheet";
import { SkeletonTable } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ui/states";
import { ScreenError } from "@/components/connection/screen-error";
import { VaultPreviewDialog, type VaultPreviewDocument } from "@/components/vault-preview-dialog";
import { WorksheetActions, WorksheetHeader, type WorksheetStep } from "@/components/worksheet";
import * as api from "@/lib/costing-api";
import { dateFmt, money } from "@/lib/format";
import { tn, tr, trc, tv } from "@/lib/i18n";
import { useCan, useCanOpenRoute } from "@/lib/route-access";
import { useResource } from "@/lib/use-resource";
import { CASH_REQUEST_BASE } from "./cash-request-model";
import { ClaimsPanel, Figure, QueryForm, RetireForm, ReturnCashForm, UnageForm, WindowPill, WriteOffForm } from "./regie-detail";
import { advanceName, CASH_ADVANCE_BASE, KIND_LABEL, regieStateLabel, regieTone } from "./regie-model";

type Open = "retire" | "return" | "query" | "writeoff" | "unage";

function AdvanceButtons({ advance: a, port, onChanged }: { advance: api.RegieDetail; port: api.RegiePort; onChanged: () => void }) {
  const can = useCan("MOD-49");
  const canReconcile = useCan("MOD-76")("edit");
  const opens = useCanOpenRoute();
  const navigate = useNavigate();
  const [open, setOpen] = React.useState<Open | null>(null);
  const close = () => setOpen(null);

  const { self } = port;
  const next = a.next || [];
  const mayRecord = a.state !== "JUSTIFIED" && next.length > 0 && (self || can("edit"));
  const mayReconcile = !self && mayRecord && Boolean(a.dossier_id) && canReconcile && opens("/costing/reconciliation");

  const justify = { label: tr("Justify"), onSelect: () => setOpen("retire") };
  let main: WorksheetStep | null = null;
  if (mayReconcile) main = { label: tr("Reconcile the File"), onSelect: () => navigate(`/costing/reconciliation?dossier=${a.dossier_id}`) };
  else if (mayRecord) main = justify;

  return (
    <WorksheetActions
      menuLabel={tr("Cash advance actions")}
      // The printed paper is Finance's: My Requests has no route to it.
      paper={self ? null : { docType: "REGIE_ADVANCE", id: a.regie_advance_id, title: advanceName(a) }}
      next={main}
      more={[
        mayReconcile && justify,
        mayRecord && { label: tr("Return Unspent Cash"), onSelect: () => setOpen("return") },
        !self && next.includes("QUERIED") && can("edit") && { label: trc("Query", "button"), onSelect: () => setOpen("query") },
        !self && a.state === "AGED_UNJUSTIFIED" && can("approve") && { label: tr("Un-age"), onSelect: () => setOpen("unage") },
      ]}
      destructive={[!self && a.state === "QUERIED" && can("approve") && { label: tr("Write Off"), onSelect: () => setOpen("writeoff") }]}
      onChanged={onChanged}
    >
      {open === "retire" ? <RetireForm advance={a} port={port} onClose={close} onSaved={onChanged} /> : null}
      {open === "return" ? <ReturnCashForm advance={a} port={port} onClose={close} onSaved={onChanged} /> : null}
      {open === "query" ? <QueryForm advance={a} onClose={close} onSaved={onChanged} /> : null}
      {open === "writeoff" ? <WriteOffForm advance={a} onClose={close} onSaved={onChanged} /> : null}
      {open === "unage" ? <UnageForm advance={a} onClose={close} onSaved={onChanged} /> : null}
    </WorksheetActions>
  );
}

export function CashAdvance360({
  id,
  variant = "page",
  onChanged,
  port = api.FINANCE_ADVANCES,
}: {
  id: string;
  variant?: "page" | "modal";
  onChanged?: () => void;
  /** Finance's routes (the default), or the holder's own from My Requests. */
  port?: api.RegiePort;
}) {
  const res = useResource(() => port.get(id), [id, port]);
  const [preview, setPreview] = React.useState<VaultPreviewDocument | null>(null);
  const a = res.data;

  if (!a && res.loading) return <SkeletonTable rows={4} cols={5} />;
  if (res.error) return <ScreenError message={res.error} what={tr("Cash Advance")} onRetry={res.reload} />;
  if (!a) return <EmptyState title={tr("Advance not found")} />;

  const changed = () => {
    res.reload();
    onChanged?.();
  };
  const rows = a.retirements || [];
  const actions = <AdvanceButtons advance={a} port={port} onChanged={changed} />;
  const head = {
    title: advanceName(a),
    titleClassName: "num",
    pills: (
      <>
        <Pill tone={regieTone(a.state)}>{regieStateLabel(a.state)}</Pill>
        {a.state === "JUSTIFIED" ? null : <WindowPill days={a.days_to_window} aged={a.is_aged} />}
      </>
    ),
    meta: [a.holder_name && tv("Held by {{who}}", { who: a.holder_name }), a.issued_on && tv("Given on {{date}}", { date: dateFmt(a.issued_on) })],
  };

  const body = (
    <div className="space-y-4">
      {a.state === "JUSTIFIED" ? (
        <p className="text-sm text-muted-foreground">{tr("All of it is accounted for. Nothing is left to do.")}</p>
      ) : null}
      <Panel title={tr("Balance")}>
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <Figure label={trc("Issued", "given")} value={money(a.amount, a.currency)} />
          <Figure label={trc("Justified", "amount")} value={money(a.justified_amount, a.currency)} />
          <Figure label={trc("Returned", "amount")} value={money(a.returned_amount, a.currency)} />
          <Figure label={trc("Open", "amount")} value={money(a.open_balance, a.currency)} strong />
        </div>
        {!port.self && (a.request_number || a.dossier_ref) ? (
          <p className="mt-4 flex flex-wrap gap-x-4 gap-y-1 border-t border-border pt-3 text-sm text-muted-foreground">
            {a.cash_request_id && a.request_number ? (
              <span>
                {tr("Payment Request")}{" "}
                <AccessLink className="num text-primary-ink underline underline-offset-2" to={`${CASH_REQUEST_BASE}/${a.cash_request_id}`} whenDenied="text">
                  {a.request_number}
                </AccessLink>
              </span>
            ) : null}
            {a.dossier_id && a.dossier_ref ? (
              <span>
                {tr("Operations File")}{" "}
                <AccessLink className="num text-primary-ink underline underline-offset-2" to={`/operations/files/${a.dossier_id}`} whenDenied="text">
                  {a.dossier_ref}
                </AccessLink>
              </span>
            ) : null}
          </p>
        ) : null}
      </Panel>

      <ClaimsPanel advance={a} port={port} onChanged={changed} onOpenProof={setPreview} />

      <Panel
        title={tr("Retirement Ledger")}
        subtitle={tn(rows.length, "{{n}} entry", "{{n}} entries")}
      >
        {rows.length === 0 ? (
          <EmptyState
            title={tr("Nothing retired yet")}
            hint={tr(
              "Receipts, returned cash and write-offs appear here as they are recorded.",
            )}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-micro uppercase text-muted-foreground">
                  <th className="py-2 pr-3 font-medium">{tr("Date")}</th>
                  <th className="py-2 pr-3 font-medium">{tr("Kind")}</th>
                  <th className="py-2 pr-3 font-medium">{tr("File")}</th>
                  <th className="py-2 pr-3 text-right font-medium">
                    {tr("Amount")}
                  </th>
                  <th className="py-2 font-medium">{trc("Proof", "document")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr
                    key={r.regie_retirement_id}
                    className="border-b border-border/60 last:border-0"
                  >
                    <td className="py-2 pr-3">
                      {dateFmt(r.retired_on || r.created_at)}
                    </td>
                    <td className="py-2 pr-3">
                      <Pill tone={r.kind === "WRITE_OFF" ? "bad" : "mute"}>
                        {trc(KIND_LABEL[r.kind] || r.kind, "advance")}
                      </Pill>
                    </td>
                    <td className="py-2 pr-3 text-muted-foreground">
                      {r.dossier_ref || "—"}
                    </td>
                    <td className="num py-2 pr-3 text-right tabular-nums">
                      {money(r.amount, a.currency)}
                    </td>
                    <td className="py-2 text-muted-foreground">
                      {/* The vault reader is Finance's; the holder sees
                          that the proof is filed, not the file itself. */}
                      {r.proof_vault_id && port.self ? (
                        tr("Filed")
                      ) : r.proof_vault_id ? (
                        <button
                          type="button"
                          className="text-primary-ink underline"
                          onClick={() =>
                            setPreview({
                              doc_id: r.proof_vault_id!,
                              title: tr("Supporting Document"),
                            })
                          }
                        >
                          {tr("Open")}
                        </button>
                      ) : (
                        "—"
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <RecordDetails kind="regie_advance" id={a.regie_advance_id} readWith={a} />
      <VaultPreviewDialog document={preview} onClose={() => setPreview(null)} />
    </div>
  );

  if (variant === "modal")
    return (
      <div className="space-y-4">
        <WorksheetHeader variant="modal" {...head} />
        {body}
        <div className={SHEET_ACTIONS}>{actions}</div>
      </div>
    );
  return (
    <Record360Page basePath={CASH_ADVANCE_BASE} backLabel={tr("Cash Advances")} id={id}>
      <WorksheetHeader {...head} actions={actions} />
      {body}
    </Record360Page>
  );
}

/** Over its list: full screen on a phone, and from My Requests, which has no page of its own for it. */
export function CashAdvance360Modal({
  id,
  name,
  onClose,
  onChanged,
  port,
}: {
  id: string;
  name?: string | null;
  onClose: () => void;
  onChanged?: () => void;
  port?: api.RegiePort;
}) {
  return (
    <RecordSheet open onClose={onClose} ownsHistory={false} eyebrow={tr("Cash Advance")} title={name || tr("Cash Advance")}>
      <CashAdvance360 id={id} variant="modal" onChanged={onChanged} port={port} />
    </RecordSheet>
  );
}

export function CashAdvance360Page() {
  const { regieAdvanceId } = useParams();
  if (!regieAdvanceId) return <EmptyState title={tr("Advance not found")} />;
  return <CashAdvance360 id={regieAdvanceId} />;
}
