/**
 * Vault › Compliance Flags (MOD-65).
 *
 * One card per client, supplier or record, worst first, with its problems in
 * plain words and one action each: Upload or Request a missing document, Open
 * the record for anything else, Waive with a reason when it does not apply. An
 * email request's replies come back to the card to approve or send back.
 * Server side: src/modules/vault/compliance_flag/.
 */

import { pageShell } from "@/lib/layout";
import * as React from "react";
import { tenant } from "@/lib/api-client";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { SkeletonTable } from "@/components/ui/skeleton";
import { errMsg, useList, useListPaged, useResource } from "@/lib/use-resource";
import { Pagination } from "@/components/ui/pagination";
import { Pill } from "@/components/ui/pill";
import { Chips } from "@/components/ui/chips";
import { Segmented } from "@/components/ui/segmented";
import { Select } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { AccessLink } from "@/components/ui/access-link";
import { useConfirm } from "@/components/ui/use-confirm";
import { useToast } from "@/components/ui/toast";
import { useCan } from "@/lib/route-access";
import { useLiveNotifications } from "@/lib/use-live-notifications";
import { dateFmt } from "@/lib/format";
import { tr, trc, tv } from "@/lib/i18n";
import { AddDocumentModal } from "@/features/masterdata/party-360";
import {
  getBoard,
  revokeWaiver,
  syncParty,
  type BoardCard,
  type RunResult,
  type Waiver,
} from "@/lib/compliance-api";
import { ComplianceCard } from "./compliance-card";
import { flagTitle, recordTitle } from "./compliance-words";
import { serverWords } from "@/lib/server-words";
import { documentTypeName } from "@/lib/names";
import { SEVERITY_LABEL, severityTone } from "./compliance-severity";
import { RequestDocumentsDialog } from "./compliance-request-dialog";

const PAGE_SIZE = 20;

/**
 * How often the board re-reads itself while it is on screen (DOC-08). A
 * client's reply arrives with the mailbox sync, which runs every 60 s; the
 * board used to stay as it was until somebody reloaded the page.
 */
const BOARD_POLL_MS = 60_000;
/** What changes a card: a reply came back, or somebody acted on one. */
const BOARD_EVENTS = new Set([
  "compliance.documents_received",
  "compliance.documents_requested",
  "compliance.document_approved",
  "compliance.document_sent_back",
]);

const AREA_LABEL: Record<string, string> = {
  all: "All",
  documents: "Documents",
  parties: "Parties",
  staff: "Staff",
  finance: "Finance",
  signatures: "Signatures",
};

const SEVERITY_OPTIONS = [
  { value: "all", label: "Any Severity" },
  ...["HARD_BLOCK", "ESCALATED", "RED", "SOFT_BLOCK_RECOMMENDATION", "WARN", "INFO"].map((s) => ({
    value: s,
    label: SEVERITY_LABEL[s],
  })),
];

type Section = "flags" | "waived" | "rules";

export function ComplianceFlagsPage() {
  const [section, setSection] = React.useState<Section>("flags");
  const can = useCan("MOD-65");
  const toast = useToast();
  const [running, setRunning] = React.useState(false);
  const [nonce, setNonce] = React.useState(0);
  const bump = React.useCallback(() => setNonce((n) => n + 1), []);

  async function runChecks() {
    setRunning(true);
    try {
      const res = await tenant<RunResult>("/compliance/run", { method: "POST", body: {} });
      const r = res && res.rechecked;
      if (!r) toast.success(tr("Checks finished."));
      else if (r.party_failures) {
        toast.error(tv("Checks finished, but {{n}} clients or suppliers could not be checked. Try again, or report it.", { n: r.party_failures }));
      } else {
        toast.success(tv("Checks finished: {{parties}} clients and suppliers, {{employees}} employees.", { parties: r.parties, employees: r.employees }));
      }
      bump();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setRunning(false);
    }
  }

  return (
    <section className={pageShell.wide}>
      <PageHeader
        eyebrow={<HubCrumb area="Control" to="/control" />}
        title={tr("Compliance Flags")}
        description={tr("Everything the compliance checks found, one card per client, supplier or record. Upload or request a missing document, open the record to fix the rest, or waive a flag with a reason.")}
        action={
          <div className="flex flex-wrap items-center gap-3">
            <Segmented
              label={tr("Compliance section")}
              value={section}
              onChange={setSection}
              options={[
                { value: "flags", label: trc("Flags", "compliance") },
                { value: "waived", label: trc("Waived", "flags") },
                { value: "rules", label: tr("Rules") },
              ]}
            />
            {section === "flags" && can("edit") && (
              <Button onClick={runChecks} loading={running}>
                {tr("Run Checks")}
              </Button>
            )}
          </div>
        }
      />
      <HubTabs />

      {section === "flags" ? (
        <FlagsBoard nonce={nonce} onChanged={bump} />
      ) : section === "waived" ? (
        <WaivedList canRevoke={can("edit")} />
      ) : (
        <RulesList />
      )}
    </section>
  );
}

/* ── Flags ─────────────────────────────────────────────────────────────── */

function FlagsBoard({ nonce, onChanged }: { nonce: number; onChanged: () => void }) {
  const can = useCan("MOD-65");
  const canParty = useCan("MOD-03");
  const toast = useToast();
  const [area, setArea] = React.useState("all");
  const [severity, setSeverity] = React.useState("all");
  const [search, setSearch] = React.useState("");
  const [q, setQ] = React.useState("");
  const [page, setPage] = React.useState(0);
  const [requesting, setRequesting] = React.useState<{ card: BoardCard; typeId?: string } | null>(null);
  const [uploading, setUploading] = React.useState<{ card: BoardCard; typeId: string | null } | null>(null);

  // Typing filters after a pause, not on every key.
  React.useEffect(() => {
    const t = setTimeout(() => setQ(search.trim()), 300);
    return () => clearTimeout(t);
  }, [search]);
  React.useEffect(() => setPage(0), [area, severity, q]);

  const board = useResource(
    () =>
      getBoard({
        area: area === "all" ? undefined : area,
        severity: severity === "all" ? undefined : severity,
        q: q || undefined,
        limit: PAGE_SIZE,
        offset: page * PAGE_SIZE,
      }),
    [area, severity, q, page, nonce],
    // Keeps the current cards on screen while it re-reads: no skeleton, no flicker.
    { poll: BOARD_POLL_MS },
  );
  // The person who asked is told the moment a reply is filed; the board moves
  // with the toast rather than a minute later.
  const reloadBoard = board.reload;
  useLiveNotifications(
    React.useCallback(
      (n) => {
        if (n.event_type_key && BOARD_EVENTS.has(n.event_type_key)) reloadBoard();
      },
      [reloadBoard],
    ),
  );
  // An empty answer of any shape is an empty board, never a crash.
  const data = board.data
    ? {
        cards: board.data.cards ?? [],
        total: board.data.total ?? 0,
        counts: board.data.counts,
        can_see_staff: board.data.can_see_staff,
        document_types: board.data.document_types ?? [],
      }
    : null;
  const shown = data ? data.cards.length : null;
  const refresh = React.useCallback(() => {
    board.reload();
    onChanged();
  }, [board, onChanged]);

  React.useEffect(() => {
    // Clearing the last card on the last page lands on the page before it.
    if (shown === 0 && page > 0) setPage(page - 1);
  }, [shown, page]);

  const filtered = area !== "all" || severity !== "all" || !!q;
  const uploadKind = uploading?.card.party_kind ?? "client";
  const mayUpload = (kind: string | null) =>
    canParty("create", kind === "supplier" ? "MOD-04" : "MOD-03");
  const mayAttach = (kind: string | null) =>
    canParty("edit", kind === "supplier" ? "MOD-04" : "MOD-03") && canParty("create", "MOD-64");

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Chips
          label={tr("Filter by area")}
          value={area}
          onChange={setArea}
          options={(["all", "documents", "parties", "staff", "finance", "signatures"] as const)
            // The server leaves the Staff count out for a reader who cannot open Employees.
            .filter((a) => a !== "staff" || data?.can_see_staff !== false)
            .map((a) => ({
            value: a,
            label: a === "all" ? trc("All", "feminine") : tr(AREA_LABEL[a]),
            count: data?.counts?.[a],
          }))}
        />
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <Input
            type="search"
            aria-label={tr("Search by name")}
            placeholder={tr("Search by name")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-9 w-56"
          />
          <Select
            aria-label={tr("Severity")}
            value={severity}
            onValueChange={setSeverity}
            className="h-9 w-52"
            options={SEVERITY_OPTIONS.map((o) => ({ ...o, label: trc(o.label, "compliance") }))}
          />
        </div>
      </div>

      {board.error ? (
        <ErrorState message={board.error} />
      ) : !data ? (
        <SkeletonTable />
      ) : data.cards.length === 0 ? (
        <EmptyState
          title={filtered ? tr("Nothing matches these filters") : tr("Nothing open")}
          hint={filtered ? tr("Clear a filter to see more.") : tr("Every check that ran came back clean.")}
        />
      ) : (
        <>
          <div className="space-y-3">
            {data.cards.map((card) => (
              <ComplianceCard
                key={card.entity_ref}
                card={card}
                documentTypes={data.document_types}
                may={{ edit: can("edit"), upload: mayUpload(card.party_kind) }}
                onChanged={refresh}
                onRequest={(c, typeId) => setRequesting({ card: c, typeId })}
                onUpload={(c, typeId) => setUploading({ card: c, typeId })}
              />
            ))}
          </div>
          <Pagination
            page={page}
            pageSize={PAGE_SIZE}
            total={data.total}
            onPageChange={setPage}
            className="flex-col items-start sm:flex-row sm:items-center"
          />
        </>
      )}

      {requesting && requesting.card.party_kind && requesting.card.party_id && (
        <RequestDocumentsDialog
          kind={requesting.card.party_kind}
          partyId={requesting.card.party_id}
          onlyTypeId={requesting.typeId}
          onClose={() => setRequesting(null)}
          onSent={refresh}
        />
      )}
      {uploading && uploading.card.party_kind && uploading.card.party_id && (
        <AddDocumentModal
          kind={uploadKind}
          partyId={uploading.card.party_id}
          isClient={uploadKind === "client"}
          initialTypeId={uploading.typeId ?? undefined}
          typeOptions={(data?.document_types ?? [])
            .filter((t) => t.applies_to === "BOTH" || t.applies_to === "ALL" || t.applies_to === uploadKind.toUpperCase())
            .map((t) => ({ value: t.document_type_id, label: documentTypeName(t.name) }))}
          canAttach={mayAttach(uploadKind)}
          onClose={() => setUploading(null)}
          onAdded={async (fileAttached) => {
            const { card } = uploading;
            toast.success(fileAttached ? tr("Document added: scan attached.") : tr("Document added."));
            // The party's flags follow its documents; recompute now rather
            // than on the next 360 open.
            try {
              if (card.party_kind && card.party_id) await syncParty(card.party_kind, card.party_id);
            } finally {
              refresh();
            }
          }}
        />
      )}
    </>
  );
}

/* ── Waived ────────────────────────────────────────────────────────────── */

function WaivedList({ canRevoke }: { canRevoke: boolean }) {
  const [page, setPage] = React.useState(0);
  const toast = useToast();
  const [confirm, confirmEl] = useConfirm();
  const { rows, error, total, reload } = useListPaged<Waiver>("/compliance/waivers", {
    page,
    pageSize: PAGE_SIZE,
  });

  async function revoke(w: Waiver) {
    const ok = await confirm({
      title: tv("Revoke the waiver on {{what}}?", { what: flagTitle(w) }),
      body: tr("The flag comes back on the next check if the problem is still there."),
      confirmLabel: tr("Revoke Waiver"),
      destructive: true,
    });
    if (!ok) return;
    try {
      await revokeWaiver(w.waiver_id);
      toast.success(tr("Waiver revoked."));
      reload();
    } catch (e) {
      toast.error(errMsg(e));
    }
  }

  if (error) return <ErrorState message={error} />;
  if (rows === null) return <SkeletonTable />;
  if (rows.length === 0)
    return <EmptyState title={tr("No waivers")} hint={tr("A waived flag is listed here with its reason.")} />;

  return (
    <>
      <ul className="lux-card divide-y divide-border">
        {rows.map((w) => (
          <li key={w.waiver_id} className="flex flex-wrap items-start gap-3 px-4 py-3">
            <div className="min-w-0 flex-1">
              <p className="text-sm">
                <span className="font-medium text-foreground">{flagTitle(w)}</span>
                {w.problem && <span className="text-muted-foreground"> {serverWords(w.problem)}</span>}
                <span className="text-muted-foreground"> · </span>
                {w.url ? (
                  <AccessLink to={w.url} whenDenied="text" className="text-foreground underline-offset-2 hover:underline">
                    {recordTitle(w)}
                  </AccessLink>
                ) : (
                  <span className="text-foreground">{recordTitle(w)}</span>
                )}
              </p>
              <p className="text-xs text-muted-foreground">
                {tv("“{{typed}}”", { typed: w.reason })} · {[w.waived_by_name, dateFmt(w.waived_at)].filter(Boolean).join(", ")}
              </p>
            </div>
            {canRevoke && (
              <Button size="sm" variant="ghost" onClick={() => revoke(w)}>
                {tr("Revoke")}
              </Button>
            )}
          </li>
        ))}
      </ul>
      <Pagination
        page={page}
        pageSize={PAGE_SIZE}
        total={total}
        onPageChange={setPage}
        className="flex-col items-start sm:flex-row sm:items-center"
      />
      {confirmEl}
    </>
  );
}

/* ── Rules ─────────────────────────────────────────────────────────────── */

type Rule = { rule_key: string; severity?: string | null; describe?: string | null };

function RulesList() {
  const { rows, error } = useList<Rule>("/compliance/catalogue");
  if (error) return <ErrorState message={error} />;
  if (rows === null) return <SkeletonTable />;
  return (
    <ul className="lux-card divide-y divide-border">
      {rows.map((r) => {
        const sev = String(r.severity || "INFO");
        return (
          <li key={r.rule_key} className="flex items-center gap-3 px-4 py-2.5">
            <span className="min-w-0 flex-1 text-sm text-foreground">{serverWords(r.describe) || r.rule_key}</span>
            <Pill tone={severityTone(sev)}>{trc(SEVERITY_LABEL[sev] ?? sev, "compliance")}</Pill>
          </li>
        );
      })}
    </ul>
  );
}
