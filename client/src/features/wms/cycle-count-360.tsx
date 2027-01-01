/**
 * One stock count: what was expected at a place, what was found there, and the
 * difference line by line. It counts at once; only its paper waits for an
 * approver, who answers here (SIG-08). Everything a person can do to it is on
 * this page (APP-51): the list only opens it.
 */
import { useParams } from "react-router-dom";
import { Record360Card, Record360Page, Record360Rail } from "@/components/record-360";
import { RecordDetails } from "@/components/record-details";
import { PaperStanding } from "@/components/record-paper-standing";
import { Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { SkeletonTable } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { LineTable } from "@/components/ui/workflow";
import { WorksheetActions, WorksheetHeader } from "@/components/worksheet";
import { dateFmt, num } from "@/lib/format";
import { tr, trc, tv } from "@/lib/i18n";
import { approvedLine, paperStep } from "@/lib/record-paper";
import { useCan, useCanOpenRoute } from "@/lib/route-access";
import { useRecordAct } from "@/lib/use-record-act";
import { useRecordName, type OnNamed } from "@/lib/use-record-name";
import { useRecordRefresh } from "@/lib/use-record-refresh";
import { useResource } from "@/lib/use-resource";
import * as api from "@/lib/wms-api";
import { COUNTS_LIST, countResult, countTitle, signed } from "./cycle-count-words";

function CountActions({ count, onChanged }: { count: api.CycleCount; onChanged: () => void }) {
  const can = useCan("MOD-38");
  const { act, busy, dialog } = useRecordAct(onChanged);
  const id = count.cycle_count_id;
  return (
    <WorksheetActions
      menuLabel={tr("Stock count actions")}
      paper={{ docType: "CYCLE_COUNT_SHEET", id, title: countTitle(count) }}
      approval={count.approval}
      next={paperStep("CYCLE_COUNT_SHEET", id, count, can("edit"), act)}
      busy={busy}
      onChanged={onChanged}
    >
      {dialog}
    </WorksheetActions>
  );
}

export function CycleCount360({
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
  const count = useResource(() => api.getCycleCount(id), [id]);
  const refresh = useRecordRefresh([count.reload], onChanged);

  const data = count.data;
  const title = data ? countTitle(data) : null;
  const slot = data ? api.slotLabel(data) : "";
  const line = data
    ? [
        slot,
        data.created_at && tv("Counted {{date}}", { date: dateFmt(data.created_at) }),
        data.counted_by_name && tv("By {{name}}", { name: data.counted_by_name }),
        approvedLine(data),
      ]
    : [];
  useRecordName({ variant, title, line, onNamed });

  if (count.loading && !data) return <SkeletonTable rows={4} cols={4} />;
  if (count.error && !data) return <ErrorState message={count.error} />;
  if (!data) return <EmptyState title={tr("Not found")} hint={tr("This stock count could not be loaded.")} />;

  const result = countResult(data);
  return (
    <div className="space-y-5">
      <WorksheetHeader
        variant={variant}
        title={countTitle(data)}
        titleClassName="num"
        pills={<Pill tone={result.right ? "ok" : "bad"}>{result.words}</Pill>}
        meta={line}
        actions={<CountActions count={data} onChanged={refresh} />}
      />

      <PaperStanding paper={data.paper} approval={data.approval} />

      <Panel title={tr("What Was Counted")}>
        <LineTable
          rows={(data.lines || []).map((l, n) => ({ ...l, n }))}
          empty={tr("Nothing was lying there.")}
          rowKey={(l) => String(l.n)}
          columns={[
            {
              label: tr("Item"),
              render: (l) => (
                <>
                  {l.item || ""}
                  {l.sku ? <span className="micro num block">{l.sku}</span> : null}
                </>
              ),
            },
            { label: tr("Expected"), align: "right", render: (l) => <span className="num">{num(l.expected)}</span> },
            { label: tr("Counted"), align: "right", render: (l) => <span className="num">{num(l.counted)}</span> },
            {
              label: tr("Difference"),
              align: "right",
              render: (l) => {
                const off = l.counted - l.expected;
                return <span className={`num ${off === 0 ? "text-muted-foreground" : off > 0 ? "text-ok" : "text-bad"}`}>{signed(off)}</span>;
              },
            },
          ]}
        />
      </Panel>

      {data.location_id ? (
        <Record360Rail>
          <Record360Card
            label={trc("Location", "warehouse")}
            value={slot || tr("Open the Location")}
            to={canOpen("/wms/locations") ? `/wms/locations?focus=${encodeURIComponent(data.location_id)}` : undefined}
          />
        </Record360Rail>
      ) : null}

      <RecordDetails kind="cycle_count" id={id} readWith={data} />
    </div>
  );
}

/** `/wms/cycle-counts/:countId` */
export function CycleCount360Page() {
  const { countId = "" } = useParams();
  return (
    <Record360Page basePath={COUNTS_LIST} backLabel={tr("Cycle Counts")} id={countId}>
      <CycleCount360 id={countId} />
    </Record360Page>
  );
}
