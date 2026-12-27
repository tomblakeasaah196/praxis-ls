/**
 * Delivery note 360° — the per-note rollup, in Details / Cargo / Progress /
 * Signatures.
 *
 * ── ONE BODY, TWO SHELLS ────────────────────────────────────────────────────
 * A page on desktop (`/operations/delivery-notes/:noteId`), the sheet on a
 * phone. The reasoning, and the shared chrome, are in
 * `components/record-360.tsx`; the rule is doc/FRONTEND_GUIDE.md §3.11.
 *
 * A delivery note is the piece of paper a driver carries and a consignee signs,
 * and its number is what a client quotes back down the phone when something is
 * disputed, so it has an address of its own.
 *
 * ── WHY THE TABS ARE THESE FOUR ─────────────────────────────────────────────
 * Details is this note: who it is for, where it goes, and what state it is in.
 * Cargo is what it carries. PROGRESS is the file it belongs to, how many of its
 * boxes are signed for, on the road and still to go, and it is a tab of its own
 * because it answers a different question: not "what is this note" but "is
 * another one needed". Signatures is who attested to it. What can be DONE to
 * the note is `delivery-note-actions.tsx`.
 */
import * as React from "react";
import { useParams } from "react-router-dom";
import { useTrailTitle } from "@/app/layout/nav-trail-context";
import { Record360Card, Record360Header, Record360Page, Record360Rail } from "@/components/record-360";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Dialog } from "@/components/ui/dialog";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { Panel } from "@/components/ui/panel";
import { SectionTabs } from "@/components/ui/section-tabs";
import { SkeletonTable } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { VaultPreviewDialog, type VaultPreviewDocument } from "@/components/vault-preview-dialog";
import { SignatureChainOnRecord, SignaturesOnRecord } from "@/features/vault/sign-document";
import { dateFmt, dateTimeFmt, num } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";
import * as api from "@/lib/operations-api";
import { useCan, useCanOpenRoute } from "@/lib/route-access";
import { useResource } from "@/lib/use-resource";
import { useUrlTab } from "@/lib/use-url-tab";
import { Fact } from "./components";
import { EarlierVersions } from "./correct-paper";
import { versionLine } from "./paper-version";
import { NoteActions } from "./delivery-note-actions";
import { DeliveryForm } from "./delivery-note-form";
import { DeliveryProgressPanel } from "./delivery-progress";
import { PaperCallouts, PaperPills, SentPanel } from "./paper-approval";
import { paperHint, paperTitle, paperWord, type NamedPaper } from "./paper-words";
import { useDeliveryProgress } from "./use-delivery-progress";

export type DeliveryNote360Tab = "details" | "cargo" | "progress" | "signatures";

/** Tab order. `details` is first and is the default: who this note is for and
 *  what state it is in is the question the other three are about. */
export const DELIVERY_360_TABS: readonly DeliveryNote360Tab[] = ["details", "cargo", "progress", "signatures"] as const;

const TAB_LABEL: Record<DeliveryNote360Tab, string> = {
  details: "Details",
  cargo: "Cargo",
  progress: "Progress",
  signatures: "Signatures",
};

/** `/operations/delivery-notes/<id>` — the base path, in one place. */
export const DELIVERY_NOTES_PATH = "/operations/delivery-notes";

/** How many boxes this note carries, counting a grouped line as its quantity. */
const noteBoxes = (note: api.DeliveryNote) =>
  (note.containers || []).reduce((t, c) => t + (c.dossier_container_line_id ? Number(c.qty) || 1 : 1), 0);

/** "Planned for" until the goods have arrived, "Delivered" from then on. */
const whenLine = (note: api.DeliveryNote) => {
  if (note.status === "DELIVERED" && note.received_at) return tv("Delivered {{date}}", { date: dateFmt(note.received_at) });
  return note.delivery_date ? tv("Planned for {{date}}", { date: dateFmt(note.delivery_date) }) : null;
};

/* ── The tabs ──────────────────────────────────────────────────────────────── */

/** Who this note is for, where it goes, and what became of it. */
function DetailsTab({ note, countable, onJump }: { note: api.DeliveryNote; countable: boolean; onJump: (tab: DeliveryNote360Tab) => void }) {
  const canOpen = useCanOpenRoute();
  const boxes = noteBoxes(note);
  const packages = (note.lines || []).length;
  return (
    <div className="space-y-5">
      {note.status === "DELIVERED" && (
        <Callout tone="ok" title={tv("Received by {{name}}", { name: note.received_by_name || "" })}>
          {[note.received_at ? dateTimeFmt(note.received_at) : "", note.reservations ? `“${note.reservations}”` : ""].filter(Boolean).join(" · ")}
        </Callout>
      )}

      <Panel title={tr("Delivery")}>
        <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          <Fact label={tr("Consignee")} value={note.consignee} />
          <Fact label={tr("Planned Date")} value={note.delivery_date ? dateFmt(note.delivery_date) : null} />
          <Fact label={tr("Contact")} value={note.contact_person} />
          <Fact label={tr("Phone")} value={note.phone} />
          <Fact wide label={tr("Delivery Address")} value={note.address} />
          <Fact label={tr("Town or Area")} value={note.city_zone} />
        </dl>
      </Panel>

      <SentPanel paper={note} />

      <Record360Rail title={tr("Related")}>
        {note.dossier_id && (
          <Record360Card
            label={tr("Operations File")}
            value={note.dossier_ref || tr("Open the File")}
            to={canOpen("/operations/files") ? `/operations/files/${encodeURIComponent(note.dossier_id)}` : undefined}
          />
        )}
        {note.client_name && <Record360Card label={tr("Client")} value={note.client_name} />}
        <Record360Card
          label={tr("Cargo")}
          value={
            [boxes ? tv("Containers: {{n}}", { n: num(boxes) }) : "", packages ? tv("Lines: {{n}}", { n: num(packages) }) : ""]
              .filter(Boolean)
              .join(" · ") || tr("Nothing on this note yet")
          }
          onClick={() => onJump("cargo")}
        />
        {countable && (
          <Record360Card label={tr("Delivery Progress")} value={tr("All the notes of this file")} onClick={() => onJump("progress")} />
        )}
      </Record360Rail>
    </div>
  );
}

/** What this note carries: the boxes, and the goods handed over as packages. */
function CargoTab({ note }: { note: api.DeliveryNote }) {
  const containers = note.containers || [];
  const lines = note.lines || [];
  if (!containers.length && !lines.length)
    return <EmptyState title={tr("Nothing on this note yet")} hint={tr("Edit the note to choose the containers or the goods it carries.")} />;
  return (
    <div className="space-y-5">
      {containers.length > 0 && (
        <Panel title={tr("Containers")}>
          <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {containers.map((c) => (
              <li key={c.delivery_note_container_id} className="rounded-md border border-border/60 px-3 py-2 text-sm">
                {c.dossier_container_line_id ? (
                  // The GROUPED shape (10708): the note states the equipment the
                  // way the file does, before any box has a number.
                  <>
                    <span className="num font-medium">
                      {c.qty ?? 1} × {c.container_type}
                    </span>
                    <span className="micro block text-muted-foreground">{tr("No number on the file yet")}</span>
                  </>
                ) : (
                  <>
                    <span className="num font-medium">{c.container_no || tr("No number yet")}</span>
                    <span className="micro num block text-muted-foreground">
                      {[c.container_type, c.seal_no ? tv("Seal {{number}}", { number: c.seal_no }) : ""].filter(Boolean).join(" · ")}
                    </span>
                  </>
                )}
                {/* Why a box already signed for goes out again. It prints on the
                    sheet, so it is said on the screen the sheet is raised from. */}
                {c.redelivery_reason ? (
                  <span className="mt-1 block text-xs text-warn">{tv("Delivered again: {{reason}}", { reason: c.redelivery_reason })}</span>
                ) : null}
              </li>
            ))}
          </ul>
        </Panel>
      )}

      {lines.length > 0 && (
        <Panel title={containers.length ? tr("Other Cargo") : tr("Cargo")}>
          <Table>
            <THead>
              <TR>
                <TH>{tr("Description")}</TH>
                <TH>{tr("Marks & Numbers")}</TH>
                <TH className="text-right">{tr("Quantity")}</TH>
                <TH className="text-right">{tr("Weight (kg)")}</TH>
              </TR>
            </THead>
            <TBody>
              {lines.map((l) => (
                <TR key={l.delivery_note_line_id}>
                  <TD className="min-w-[12rem]">{l.label}</TD>
                  <TD className="text-muted-foreground">{l.marks}</TD>
                  <TD className="num text-right">{num(l.qty ?? 0)}</TD>
                  <TD className="num text-right">{l.gross_weight_kg != null ? num(l.gross_weight_kg) : ""}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </Panel>
      )}
    </div>
  );
}

/**
 * What the client signed first: it is what the note is for. Then who was asked
 * (the chain) and who has signed (the seals), which draw nothing at all for a
 * tenant with online signatures switched off.
 */
function SignaturesTab({ note, stamp }: { note: api.DeliveryNote; stamp: number }) {
  const [preview, setPreview] = React.useState<VaultPreviewDocument | null>(null);
  const entityRef = `delivery_note:${note.delivery_note_id}`;
  const scan = note.signature_vault_id;
  return (
    <div className="space-y-5">
      <Panel
        title={tr("Client's Signature")}
        action={
          scan ? (
            <Button size="sm" variant="outline" onClick={() => setPreview({ doc_id: scan, title: tr("Signed Copy") })}>
              {tr("View Signed Copy")}
            </Button>
          ) : undefined
        }
      >
        {note.received_at ? (
          <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
            <Fact label={tr("Received By")} value={note.received_by_name} />
            <Fact label={tr("Date")} value={dateTimeFmt(note.received_at)} />
            <Fact wide label={tr("Reservations")} value={note.reservations} />
          </dl>
        ) : (
          <p className="text-sm text-muted-foreground">
            {note.status === "DRAFT" ? tr("The client signs when the goods arrive, once the note has been issued.") : tr("Not signed yet.")}
          </p>
        )}
      </Panel>
      <SignatureChainOnRecord entityRef={entityRef} title={tr("Out for Signature")} refreshKey={stamp} />
      <SignaturesOnRecord entityRef={entityRef} title={tr("Signatures on This Note")} refreshKey={stamp} />
      <EarlierVersions paper={note.paper} />
      <VaultPreviewDialog document={preview} onClose={() => setPreview(null)} />
    </div>
  );
}

/* ── The 360 ───────────────────────────────────────────────────────────────── */

/**
 * The body. Both shells render this and neither adds content of its own.
 *
 * `variant` decides only what the shell has ALREADY drawn: the dialog puts the
 * reference in its title bar, so the page draws the header card and the modal
 * draws a status line instead. The ACTIONS belong in both.
 */
export function DeliveryNote360({
  id,
  variant = "page",
  onChanged,
  onRead,
}: {
  id: string;
  variant?: "page" | "modal";
  /** The list behind this view reloads when the note's status changes. */
  onChanged?: () => void;
  /** The sheet around this view takes its title from the note itself. */
  onRead?: (paper: NamedPaper) => void;
}) {
  const can = useCan("MOD-32");
  const note = useResource(() => api.getDeliveryNote(id), [id]);
  const data = note.data;
  // Before the early returns below: the file is not known until `data` lands,
  // and a hook cannot be called conditionally. An empty id fetches nothing.
  const progress = useDeliveryProgress(data?.dossier_id || "");
  const [tab, setTab] = useUrlTab<DeliveryNote360Tab>(DELIVERY_360_TABS, "details");
  const [editing, setEditing] = React.useState(false);
  /** Bumped on every change, for the panels that read their own lists. */
  const [stamp, setStamp] = React.useState(0);

  // Both are stable callbacks; the objects holding them are fresh every render,
  // so depending on the objects would rebuild this on every one.
  const { reload: reloadNote } = note;
  const { reload: reloadProgress } = progress;
  const refresh = React.useCallback(() => {
    reloadNote();
    // Confirming a delivery moves boxes from "out with a driver" to "signed
    // for", and the Progress tab is on this same screen.
    reloadProgress();
    setStamp((n) => n + 1);
    onChanged?.();
  }, [reloadNote, reloadProgress, onChanged]);

  // Names this step for the back-arrow tooltip and the hold-menu. The route can
  // only ever say "Delivery Notes"; this screen knows which one.
  useTrailTitle(variant === "page" && data ? data.ref || paperWord("DELIVERY_NOTE", "draftTitle") : null);

  React.useEffect(() => {
    if (data) onRead?.(data);
  }, [data, onRead]);

  // The count comes first as well: it decides a strip and a tab, and they are not
  // to appear or go under the hand of somebody who has started reading.
  if (note.loading || (progress.loading && !progress.data)) return <SkeletonTable rows={5} cols={4} />;
  if (note.error) return <ErrorState message={note.error} />;
  if (!data) return <EmptyState title={tr("Not found")} hint={tr("This delivery note could not be loaded.")} />;

  const p = progress.data;
  // A file whose service type captures no containers has no boxes to count, and
  // a strip of zeros is a strip that teaches operators to ignore strips.
  const countable = !!p && p.captures_containers && p.total > 0;
  const boxes = noteBoxes(data);
  const count: Partial<Record<DeliveryNote360Tab, string>> = {
    cargo: boxes || data.lines?.length ? String(boxes || data.lines?.length) : undefined,
  };
  // The Progress tab follows the FILE's boxes from one note to the next, so a
  // file without any has no such tab, and a link to it lands on Details.
  const tabs = DELIVERY_360_TABS.filter((value) => value !== "progress" || countable || Boolean(progress.error));
  const activeTab: DeliveryNote360Tab = tabs.includes(tab) ? tab : "details";
  const actions = <NoteActions note={data} onEdit={() => setEditing(true)} onChanged={refresh} />;

  return (
    <div className="space-y-5">
      {variant === "page" ? (
        <Record360Header
          title={data.ref || paperWord("DELIVERY_NOTE", "draftTitle")}
          titleClassName={data.ref ? "num" : undefined}
          pills={<PaperPills kind="DELIVERY_NOTE" paper={data} />}
          subtitle={paperHint("DELIVERY_NOTE", data)}
          meta={[versionLine(data.paper), data.consignee, data.dossier_ref && tv("File {{ref}}", { ref: data.dossier_ref }), whenLine(data)]}
          actions={actions}
        />
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <PaperPills kind="DELIVERY_NOTE" paper={data} />
            <span className="text-sm text-muted-foreground">{paperHint("DELIVERY_NOTE", data)}</span>
          </div>
          {actions}
        </div>
      )}

      <PaperCallouts paper={data} blockers={data.issue_blockers || []} onComplete={can("edit") ? () => setEditing(true) : undefined} />
      {data.status === "CANCELLED" && data.cancel_reason ? (
        <Callout tone="bad" title={tr("Cancelled.")}>
          {data.cancel_reason}
        </Callout>
      ) : null}

      {/* The FILE's boxes, not this note's: the figures that decide whether
          another note is needed. Absent entirely on a file that captures no
          containers, for the same reason the Progress panel is. */}
      {countable && p && (
        <KpiRow stack>
          <KpiTile
            label={tr("Delivered")}
            value={`${num(p.delivered)} / ${num(p.total)}`}
            tone="ok"
            onClick={() => setTab("progress")}
            ariaLabel={tr("Delivered: open the Progress tab")}
          />
          <KpiTile
            label={tr("Out with a Driver")}
            value={num(p.in_transit)}
            tone={p.in_transit > 0 ? "warn" : "accent"}
            onClick={() => setTab("progress")}
            ariaLabel={tr("Out with a driver: open the Progress tab")}
          />
          <KpiTile
            label={tr("Still to Go")}
            value={num(p.outstanding)}
            tone={p.outstanding > 0 ? "warn" : "accent"}
            onClick={() => setTab("progress")}
            ariaLabel={tr("Still to go: open the Progress tab")}
          />
          <KpiTile
            label={tr("On This Note")}
            value={num(boxes)}
            onClick={() => setTab("cargo")}
            ariaLabel={tr("Containers on this note: open the Cargo tab")}
          />
        </KpiRow>
      )}

      <SectionTabs
        label={tr("Delivery note sections")}
        value={activeTab}
        onChange={setTab}
        sticky
        record={{ kind: tr("Delivery note"), name: data.ref || paperWord("DELIVERY_NOTE", "draftTitle") }}
        tabs={tabs.map((value) => ({ value, label: tr(TAB_LABEL[value]), count: count[value] }))}
      />

      {activeTab === "details" && <DetailsTab note={data} countable={countable} onJump={setTab} />}
      {activeTab === "cargo" && <CargoTab note={data} />}
      {activeTab === "progress" &&
        (progress.error ? (
          <ErrorState message={progress.error} />
        ) : (
          <DeliveryProgressPanel progress={p} highlightNoteRef={data.ref || null} />
        ))}
      {activeTab === "signatures" && <SignaturesTab note={data} stamp={stamp} />}

      {editing && <DeliveryForm note={data} onClose={() => setEditing(false)} onSaved={refresh} />}
    </div>
  );
}

/**
 * The phone shell. Opened over the list from `?focus=<id>`, dismissed like any
 * other sheet — which is what a detail view has to be on a viewport where a
 * full-page drill-in is a navigation dead end.
 */
export function DeliveryNote360Modal({
  id,
  row,
  onClose,
  onChanged,
}: {
  id: string;
  /** The list row when the list holds it, so the sheet has its name at once. A
   *  link may open one it does not hold, and the sheet then names itself. */
  row?: NamedPaper | null;
  onClose: () => void;
  onChanged?: () => void;
}) {
  const [read, setRead] = React.useState<NamedPaper>();
  const paper = read ?? row;
  return (
    <Dialog
      open
      onClose={onClose}
      size="xl"
      title={paperTitle("DELIVERY_NOTE", paper)}
      description={paper?.dossier_ref ? tv("File {{ref}}", { ref: paper.dossier_ref }) : undefined}
    >
      <DeliveryNote360 id={id} variant="modal" onChanged={onChanged} onRead={setRead} />
    </Dialog>
  );
}

/**
 * `/operations/delivery-notes/:noteId` — the desktop shell.
 *
 * A full route because a delivery-note reference is what a client quotes back
 * down the phone when a delivery is disputed, and it has to be something you
 * can send to the person who has to answer them.
 */
export function DeliveryNote360Page() {
  const { noteId = "" } = useParams();
  return (
    <Record360Page basePath={DELIVERY_NOTES_PATH} backLabel={tr("Delivery Notes")} id={noteId}>
      <DeliveryNote360 id={noteId} variant="page" />
    </Record360Page>
  );
}
