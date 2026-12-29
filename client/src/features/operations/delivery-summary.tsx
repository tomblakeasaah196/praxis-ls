/**
 * The Delivery Summary on its file (DEL-10): offered once the client has signed
 * for every container. The signed notes fold inside it, each opening on what it
 * carried, and the summary itself is a paper to view, download or send. Nobody
 * signs it: the signed notes are the proof.
 */
import { deliveryProof } from "@praxis/shared";
import { DocButton } from "@/components/doc-button";
import { AccessLink } from "@/components/ui/access-link";
import { Card } from "@/components/ui/card";
import { Pill } from "@/components/ui/pill";
import { dateFmt, num } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";
import type { FileDeliverySummary } from "@/lib/operations-api";
import { DELIVERY_NOTES_PATH } from "./delivery-note-360";
import { paperStatus } from "./paper-words";

type Note = FileDeliverySummary["notes"][number];

/** What the note carried, a line each: "EXLU1234560 · 40'HC · SL889231". */
const carried = (n: Note): string[] => [
  ...n.containers.map((c) =>
    [c.container_no || `${num(c.qty)} × ${c.container_type || tr("Container")}`, c.container_no && c.container_type, c.seal_no, c.redelivery_reason]
      .filter(Boolean)
      .join(" · "),
  ),
  ...n.lines.map((l) => `${num(l.qty)} × ${l.label}`),
];

export function DeliverySummaryCard({ fileId, summary }: { fileId: string; summary: FileDeliverySummary }) {
  const unsigned = summary.notes.filter((n) => deliveryProof.notSigned(n.proof)).length;
  return (
    <Card className="mb-1.5 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-medium text-foreground">{tr("Delivery Summary")}</h3>
          <p className="micro">
            {unsigned
              ? tv("Every container is delivered: {{n}} of {{total}}. Delivery notes not signed yet: {{unsigned}}.", { n: num(summary.delivered), total: num(summary.total), unsigned: num(unsigned) })
              : tv("The client has signed for every container: {{n}} of {{total}}.", { n: num(summary.delivered), total: num(summary.total) })}
          </p>
        </div>
        <DocButton docType="DELIVERY_SUMMARY" id={fileId} title={tr("Delivery Summary")} label={tr("View")} />
      </div>
      <ul className="mt-2 space-y-1.5">
        {summary.notes.map((n) => (
          <li key={n.delivery_note_id}>
            <details className="rounded-md border border-border">
              <summary className="cursor-pointer px-3 py-2 text-sm">
                <span className="num font-medium text-foreground">{n.number}</span>
                <span className="micro ml-2">
                  {[
                    n.received_at && tv("Delivered on {{date}}", { date: dateFmt(n.received_at) }),
                    n.received_by_name && tv("Received by {{name}}", { name: n.received_by_name }),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
                {deliveryProof.notSigned(n.proof) ? (
                  <Pill className="ml-2" tone="warn">
                    {paperStatus("DELIVERY_NOTE", "DELIVERED", n.proof)}
                  </Pill>
                ) : null}
              </summary>
              <div className="space-y-2 border-t border-border px-3 py-2 text-sm">
                <ul className="space-y-0.5">
                  {carried(n).map((line, i) => (
                    <li key={i} className="num">
                      {line}
                    </li>
                  ))}
                </ul>
                {n.reservations ? (
                  <p>
                    <span className="block text-muted-foreground">{tr("Comments and Reservations")}</span>
                    {n.reservations}
                  </p>
                ) : null}
                <AccessLink
                  whenDenied="hide"
                  className="text-sm font-medium text-primary-ink underline underline-offset-2"
                  to={`${DELIVERY_NOTES_PATH}/${n.delivery_note_id}`}
                >
                  {tr("Open Delivery Note")}
                </AccessLink>
              </div>
            </details>
          </li>
        ))}
      </ul>
    </Card>
  );
}
