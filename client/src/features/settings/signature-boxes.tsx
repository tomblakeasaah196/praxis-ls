/**
 * Which signature boxes each paper prints, one tick per box (SIG-08, owner
 * decisions of 29/12/2026). Shown twice, because it is looked for in two ways:
 * under a document's own numbering, and all papers together on the Signatures
 * tab. A tick is saved as soon as it is made; it changes what is drawn on the
 * papers printed from now on, never who signs.
 */
import * as React from "react";
import { paperBoxes } from "@praxis/shared";
import { tr, tv } from "@/lib/i18n";
import { useCan } from "@/lib/route-access";
import type { PaperBoxesRow } from "@/lib/signature-boxes-api";
import { Callout } from "@/components/ui/callout";
import { Checkbox } from "@/components/ui/checkbox";
import { LockIcon } from "@/components/ui/icons";
import { InfoHint } from "@/components/ui/info-hint";
import { ErrorState } from "@/components/ui/states";
import { SkeletonTable } from "@/components/ui/skeleton";
import { docTypeLabel } from "@/features/vault/signature-vocab";
import type { SignatureBoxes } from "./use-signature-boxes";

type Side = paperBoxes.Side;
const SIDES: readonly { side: Side; label: string }[] = [
  { side: "ours", label: "Our Signature" },
  { side: "theirs", label: "Others Who Sign" },
];

const nameOf = (type: string) => tr(docTypeLabel(type));

function PaperRow({ row, boxes, mayEdit }: { row: PaperBoxesRow; boxes: SignatureBoxes; mayEdit: boolean }) {
  const name = nameOf(row.doc_type);
  const paper = paperBoxes.paperOf(row.doc_type);
  const mixed = row.off_for.length > 0;
  return (
    <li className="grid gap-2 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_11rem_11rem] sm:items-center sm:gap-4">
      <div className="min-w-0">
        <div className="flex items-center gap-1.5 text-sm font-medium">
          <span className="min-w-0 break-words">{name}</span>
          {row.locked && (
            <>
              <LockIcon aria-hidden width={14} height={14} className="shrink-0 text-muted-foreground" />
              <InfoHint label={tv("Why {{name}} always prints its boxes", { name })}>
                {tr("This paper means nothing without its signature, so its boxes always print.")}
              </InfoHint>
            </>
          )}
          {boxes.saved === row.doc_type && (
            <span role="status" className="text-xs font-normal text-ok">{tr("Saved.")}</span>
          )}
        </div>
        {mixed && (
          <p className="text-xs text-muted-foreground">
            {tv("Left out for {{names}}. Tick it to print it for every company.", { names: row.off_for.join(", ") })}
          </p>
        )}
      </div>
      {SIDES.map(({ side, label }) =>
        row[side] === null ? (
          <span key={side} className="hidden sm:block" />
        ) : (
          <Checkbox
            key={side}
            label={<span>{tr(label)}<span className="sr-only">, {name}</span></span>}
            about={side === "theirs" && paper?.onceSigned ? tr("Printed once the supplier signs.") : undefined}
            checked={mixed ? "indeterminate" : row[side] === true}
            onCheckedChange={(on) => void boxes.tick(row, side, on)}
            disabled={!mayEdit || row.locked || boxes.busy === row.doc_type}
          />
        ),
      )}
    </li>
  );
}

function Papers({ types, boxes }: { types: readonly string[]; boxes: SignatureBoxes }) {
  const mayEdit = useCan("MOD-70")("edit");
  const rows = types.map((t) => boxes.rows.find((r) => r.doc_type === t)).filter((r): r is PaperBoxesRow => !!r);
  if (!rows.length) return null;
  return (
    <ul className="divide-y rounded-lg border bg-background">
      {rows.map((row) => <PaperRow key={row.doc_type} row={row} boxes={boxes} mayEdit={mayEdit} />)}
    </ul>
  );
}

const ABOUT = "What is drawn on the papers printed from now on. It changes nothing about who signs or how, and a paper already signed stays as it is. A signed paper whose box is left out still prints the code that proves it.";

function Heading({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-1.5">
      <h2 className="text-sm font-medium">{children}</h2>
      <InfoHint label={tr("About signature boxes")}>{tr(ABOUT)}</InfoHint>
    </div>
  );
}

/** The boxes of the papers numbered by one series, under its numbering. Nothing for a series that prints no paper. */
export function SeriesBoxes({ series, boxes }: { series: string; boxes: SignatureBoxes }) {
  const own = paperBoxes.PAPERS.filter((p) => p.series === series);
  const types = paperBoxes.PAPERS.filter((p) => own.includes(p) || own.some((o) => o.type === p.follows)).map((p) => p.type);
  if (!types.length || boxes.loading || boxes.failed) return null;
  return (
    <section className="space-y-2">
      <Heading>{tr("Signature Boxes")}</Heading>
      {boxes.error && <Callout tone="bad">{boxes.error}</Callout>}
      <Papers types={types} boxes={boxes} />
    </section>
  );
}

/** Every paper the company prints, with its boxes. */
export function SignatureBoxesList({ boxes }: { boxes: SignatureBoxes }) {
  if (boxes.loading) return <SkeletonTable rows={8} cols={3} />;
  if (boxes.failed) return <ErrorState message={boxes.failed} />;
  return (
    <div className="space-y-5">
      <Heading>{tr("Signature Boxes on Each Paper")}</Heading>
      {boxes.error && <Callout tone="bad">{boxes.error}</Callout>}
      {paperBoxes.GROUPS.map((group) => (
        <section key={group} className="space-y-2">
          <h3 className="micro">{tr(group)}</h3>
          <Papers types={paperBoxes.PAPERS.filter((p) => p.group === group).map((p) => p.type)} boxes={boxes} />
        </section>
      ))}
    </div>
  );
}
