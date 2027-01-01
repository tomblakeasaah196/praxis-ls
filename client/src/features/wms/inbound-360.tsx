/**
 * One warehouse receipt: goods that came in. It waits for its quality check,
 * which passes it, into a place of the warehouse, or rejects it. Checked, its
 * paper goes to its approver, who answers here (SIG-08). Everything a person can
 * do to it is on this page (APP-51): the list only opens it.
 */
import * as React from "react";
import { useParams } from "react-router-dom";
import { Record360Card, Record360Page, Record360Rail } from "@/components/record-360";
import { RecordDetails } from "@/components/record-details";
import { PaperStanding } from "@/components/record-paper-standing";
import { LocationSelect } from "@/components/record-select";
import { Button } from "@/components/ui/button";
import { Field, Modal } from "@/components/ui/modal";
import { Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { SkeletonTable } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { LineTable } from "@/components/ui/workflow";
import { WorksheetActions, WorksheetHeader, type WorksheetStep } from "@/components/worksheet";
import { dateFmt, num } from "@/lib/format";
import { tr, trc, tv } from "@/lib/i18n";
import type { Picked } from "@/lib/picked";
import { approvedLine, paperStep } from "@/lib/record-paper";
import { useCan, useCanOpenRoute } from "@/lib/route-access";
import { useRecordAct } from "@/lib/use-record-act";
import { useRecordName, type OnNamed } from "@/lib/use-record-name";
import { useRecordRefresh } from "@/lib/use-record-refresh";
import { errMsg, useResource } from "@/lib/use-resource";
import * as api from "@/lib/wms-api";
import { INBOUND_LIST, QA_TONE, qaState, receiptTitle } from "./inbound-words";

/** The goods are good: where they are put away. */
function PassModal({ id, onClose, onSaved }: { id: string; onClose: () => void; onSaved: () => void }) {
  const [place, setPlace] = React.useState<Picked>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.setInboundQa(id, "PASSED", place?.id);
      onSaved();
      onClose();
    } catch (err) {
      setError(errMsg(err));
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title={tr("Pass QA")} description={tr("The goods are accepted and put away. This cannot be undone.")}>
      <form className="space-y-4" onSubmit={submit}>
        <Field label={tr("Putaway Location")}>
          <LocationSelect label={tr("Putaway Location")} value={place} onChange={setPlace} clearable />
        </Field>
        {error ? <ErrorState message={error} /> : null}
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            {tr("Cancel")}
          </Button>
          <Button type="submit" loading={busy}>
            {tr("Pass QA")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/** POST /inbound/:id/qa is MOD-33 `edit`, for a pass and a reject alike. */
function ReceiptActions({ receipt, onChanged }: { receipt: api.GrnInbound; onChanged: () => void }) {
  const can = useCan("MOD-33");
  const { act, busy, dialog } = useRecordAct(onChanged);
  const [passing, setPassing] = React.useState(false);
  const id = receipt.grn_inbound_id;
  const mayCheck = receipt.qa_status === "HOLD" && can("edit");
  const next: WorksheetStep | null = mayCheck
    ? { label: tr("Pass QA"), onSelect: () => setPassing(true) }
    : receipt.qa_status === "HOLD"
      ? null
      : paperStep("GRN", id, receipt, can("edit"), act);

  return (
    <WorksheetActions
      menuLabel={tr("Goods receipt actions")}
      paper={{ docType: "GRN", id, title: receiptTitle(receipt) }}
      approval={receipt.approval}
      next={next}
      destructive={[
        mayCheck && {
          label: tr("Reject the Goods"),
          onSelect: () =>
            void act(() => api.setInboundQa(id, "REJECTED"), {
              ask: {
                title: tr("Reject these goods?"),
                body: tr("They do not enter the stock. This cannot be undone."),
                confirmLabel: tr("Reject the Goods"),
                destructive: true,
              },
            }),
        },
      ]}
      busy={busy}
      onChanged={onChanged}
    >
      {dialog}
      {passing ? <PassModal id={id} onClose={() => setPassing(false)} onSaved={onChanged} /> : null}
    </WorksheetActions>
  );
}

export function Inbound360({
  id,
  variant = "page",
  onChanged,
  onNamed,
}: {
  id: string;
  variant?: "page" | "modal";
  onChanged?: () => void;
  onNamed?: OnNamed;
}) {
  const canOpen = useCanOpenRoute();
  const receipt = useResource(() => api.getInbound(id), [id]);
  const refresh = useRecordRefresh([receipt.reload], onChanged);

  const data = receipt.data;
  const title = data ? receiptTitle(data) : null;
  const slot = data ? api.slotLabel(data) : "";
  const line = data
    ? [
        data.client_name,
        data.dossier_ref && tv("File {{ref}}", { ref: data.dossier_ref }),
        data.created_at && tv("Received {{date}}", { date: dateFmt(data.created_at) }),
        slot && tv("Put away at {{place}}", { place: slot }),
        approvedLine(data),
      ]
    : [];
  useRecordName({ variant, title, line, onNamed });

  if (receipt.loading && !data) return <SkeletonTable rows={4} cols={4} />;
  if (receipt.error && !data) return <ErrorState message={receipt.error} />;
  if (!data) return <EmptyState title={tr("Not found")} hint={tr("This goods receipt could not be loaded.")} />;

  return (
    <div className="space-y-5">
      <WorksheetHeader
        variant={variant}
        title={receiptTitle(data)}
        titleClassName="num"
        pills={<Pill tone={QA_TONE[data.qa_status] || "mute"}>{qaState(data.qa_status)}</Pill>}
        meta={line}
        actions={<ReceiptActions receipt={data} onChanged={refresh} />}
      />

      <PaperStanding paper={data.paper} approval={data.approval} />

      <Panel title={tr("Received Items")}>
        <LineTable
          rows={data.lines || []}
          empty={tr("No item was listed on this receipt.")}
          rowKey={(l) => l.grn_line_id}
          columns={[
            { label: tr("Item"), render: (l) => l.item || "" },
            { label: trc("Ordered", "goods"), align: "right", render: (l) => <span className="num">{num(l.ordered)}</span> },
            { label: trc("Received", "goods"), align: "right", render: (l) => <span className="num">{num(l.received)}</span> },
            { label: trc("Condition", "goods"), render: (l) => l.condition || "" },
          ]}
        />
      </Panel>

      {(data.dossier_id && data.dossier_ref) || data.putaway_location ? (
        <Record360Rail>
          {data.dossier_id && data.dossier_ref ? (
            <Record360Card
              label={tr("Operations File")}
              value={data.dossier_ref}
              to={canOpen("/operations/files") ? `/operations/files/${encodeURIComponent(data.dossier_id)}` : undefined}
            />
          ) : null}
          {data.putaway_location ? (
            <Record360Card
              label={trc("Location", "warehouse")}
              value={slot || tr("Open the Location")}
              to={canOpen("/wms/locations") ? `/wms/locations?focus=${encodeURIComponent(data.putaway_location)}` : undefined}
            />
          ) : null}
        </Record360Rail>
      ) : null}

      <RecordDetails kind="inbound" id={id} readWith={data} />
    </div>
  );
}

/** `/wms/inbound/:receiptId` */
export function Inbound360Page() {
  const { receiptId = "" } = useParams();
  return (
    <Record360Page basePath={INBOUND_LIST} backLabel={tr("Inbound / GRN")} id={receiptId}>
      <Inbound360 id={receiptId} />
    </Record360Page>
  );
}
