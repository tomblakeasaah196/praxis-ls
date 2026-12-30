/**
 * Clients — customer 360° command centre (spec §8.2). Pick a client to see the
 * full dossier: compliance and KYC state, banks, contacts, addresses,
 * registrations, beneficial owners, and the GL-derived receivables rollup, plus
 * the verify / block / convert lifecycle actions. The rich view is shared with
 * the supplier master (party-360.tsx).
 */
import { pageShell } from "@/lib/layout";
import { IndexRow } from "@/components/ui/index-row";
import { SortControl, UpdatedOn } from "@/components/list-order";
import { tr, tv } from "@/lib/i18n";
import * as React from "react";
import { useRecordParam, useTrailTitle } from "@/app/layout/nav-trail-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Pill } from "@/components/ui/pill";
import { EmptyState, ErrorState, LoadingRow } from "@/components/ui/states";
import { SplitPane } from "@/components/ui/split-pane";
import { IndexList, IndexPane } from "@/components/ui/index-pane";
import { isDesktopNow } from "@/lib/use-media-query";
import { PageHeader } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { useReadAgain, useResource } from "@/lib/use-resource";
import { enumLabel } from "@/lib/format";
import * as api from "@/lib/masterdata-api";
import { ClientForm } from "./clients";
import { usePartyRegister, REGISTER_PAGE_SIZE } from "./party-register";
import { PageSettingsButton } from "@/components/page-settings-button";
import { Pagination } from "@/components/ui/pagination";
import { PartyDossier } from "./party-360";
import { MasterDataSettings } from "./master-data-settings";
import { useImportPartiesItem } from "./import-parties-action";
import { PageActionsMenu } from "@/components/page-actions-menu";
import { Modal } from "@/components/ui/modal";
import { tenant } from "@/lib/api-client";
import { useCanUseModule, useCan } from "@/lib/route-access";
import {
  ClientRequestsPanel,
  type StaffRequest,
} from "@/features/portal/client-portal-staff";
import { useSearchParams } from "react-router-dom";
import { SectionTabs } from "@/components/ui/section-tabs";
import { AccountOpeningFormsModal } from "./account-opening/forms-panel";
import { ApplicationsList, ApplicationReviewModal } from "./account-opening/applications";
import { countApplications } from "@/lib/client-applications-api";

const shell = pageShell.wide;

export function ClientsPage() {
  const can = useCan("MOD-03");
  const clients = usePartyRegister<api.Client>("/clients", (c) => c.client_id);
  const { q, setQ, search } = clients;
  const [editing, setEditing] = React.useState<api.Client | "new" | null>(null);
  const readAgain = useReadAgain();
  const [settings, setSettings] = React.useState(false);
  // What clients sent through their portal that is waiting for us — across
  // every client, so an upload never waits for someone to open the right
  // client first. It lived on Settings → Client support until client
  // management moved here.
  const canClientPortal = useCanUseModule("MOD-29");
  const [queueOpen, setQueueOpen] = React.useState(false);
  const toReview = useResource(
    () =>
      canClientPortal
        ? tenant<StaffRequest[]>("/portal/client-requests?status=SUBMITTED")
        : Promise.resolve([] as StaffRequest[]),
    [canClientPortal],
  );
  // A tenant without the client portal answers FEATURE_DISABLED: no queue then.
  const showPortalQueue = canClientPortal && !toReview.error;
  // Signed account opening forms wait in the same queue (15620).
  const applications = useResource(() => countApplications(), []);
  const showApplications = !applications.error;
  const applicationCount = applications.data?.open ?? 0;
  const portalCount = showPortalQueue ? toReview.data?.length ?? 0 : 0;
  const reviewCount = portalCount + applicationCount;
  const showQueue = showPortalQueue || showApplications;
  const [queueTab, setQueueTab] = React.useState<"applications" | "portal">("applications");
  const [formsOpen, setFormsOpen] = React.useState(false);
  // One application, by URL: the approval inbox and the team's email link here.
  const [params, setParams] = useSearchParams();
  const applicationId = params.get("application");
  const [listVersion, setListVersion] = React.useState(0);
  const openApplication = (id: string | null) => {
    const next = new URLSearchParams(params);
    if (id) next.set("application", id);
    else next.delete("application");
    setParams(next);
  };
  const importItem = useImportPartiesItem("client");

  const rows = clients.rows;
  /*
   * WHICH RECORD IS OPEN LIVES IN THE URL (`?focus=<id>`), not in state, so
   * that picking one from this list is a step the back and forward arrows can
   * reach — see app/layout/nav-trail-context.tsx. It also makes every row
   * here linkable, which the 360 drill-ins elsewhere in the app already
   * assume they can do.
   */
  const {
    record: selected,
    id: selId,
    open: select,
    openId,
    close,
    preselect,
  } = useRecordParam(clients.known, (c) => c.client_id);
  // The list opens on its first row. `preselect` writes the same param with
  // `replace`: the user did not navigate here, so it must not become a step
  // the back arrow can land on. A desktop only — on a phone the client opens
  // as a full-screen sheet over the list (SplitPane onClose), and opening one
  // unasked would cover the list on arrival.
  React.useEffect(() => {
    if (!selId && rows.length && isDesktopNow()) preselect(rows[0]);
  }, [rows, selId, preselect]);
  // Names this step for the arrow tooltips and the hold-menu.
  useTrailTitle(selected ? selected.name : null);

  return (
    <section className={shell}>
      <PageHeader
        eyebrow={<HubCrumb area="Master Data" to="/master" />}
        title={tr("Clients")}
        description={tr("Customer master with a live 360: compliance, KYC, banks, terms and receivables.")}
        action={
          <div className="flex items-center gap-2">
            {can("create") && (
              <Button onClick={() => setEditing("new")}>
                {tr("New Client")}
              </Button>
            )}
            <PageSettingsButton label={tr("Settings")} onClick={() => setSettings(true)} />
            <PageActionsMenu
              items={[
                showQueue && {
                  key: "review",
                  label: tr("To Review"),
                  count: reviewCount,
                  onSelect: () => {
                    // Open on whichever side has something waiting, and on the
                    // account openings when neither has.
                    setQueueTab(showApplications && (applicationCount || !portalCount) ? "applications" : "portal");
                    setQueueOpen(true);
                  },
                },
                importItem,
                (can("create") || can("edit")) && {
                  key: "account-opening",
                  label: tr("Account Opening Form"),
                  onSelect: () => setFormsOpen(true),
                },
              ]}
            />
          </div>
        }
      />
      <HubTabs />
      {clients.error ? (
        <ErrorState message={clients.error} />
      ) : (
        <SplitPane
          storageKey="master.clients"
          label={tr("Client list width")}
          defaultSize={260}
          min={200}
          max={480}
          activeKind={tr("Client")}
          active={!!selected}
          recordKey={selId}
          onClose={close}
          sheetTitle={selected?.name}
          selectionInUrl
        >
          <IndexPane>
            <Input
              type="search"
              aria-label={tr("Search Clients")}
              placeholder={tr("Name, reference, NIU or email")}
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
            <SortControl order={clients.order} />
            <IndexList>
              {clients.loading ? (
                <LoadingRow label={tr("Loading clients…")} />
              ) : rows.length === 0 ? (
                search ? (
                  <div className="px-3 py-4 micro">
                    {tv("No client matches “{{q}}”.", { q: search })}
                  </div>
                ) : (
                  <EmptyState
                    title={tr("No clients yet")}
                    action={
                      can("create") ? (
                        <Button size="sm" onClick={() => setEditing("new")}>
                          {tr("New Client")}
                        </Button>
                      ) : undefined
                    }
                  />
                )
              ) : (
                rows.map((c) => {
                  // Bug #10: prefer the lifecycle ladder over the boolean.
                  const status = c.registration_status || (c.is_active ? "ACTIVE" : "DEACTIVATED");
                  const tone = status === "ACTIVE" ? "ok" : status === "PENDING_REVIEW" ? "blue" : "mute";
                  const label = enumLabel(status);
                  return (
                    <IndexRow
                      key={c.client_id}
                      selected={c.client_id === selId}
                      onClick={() => select(c)}
                      className="items-center justify-between gap-2"
                    >
                      <span className="min-w-0">
                        <span className="block truncate font-medium">{c.name}</span>
                        <UpdatedOn at={c.changed_at} />
                      </span>
                      <Pill tone={tone}>{label}</Pill>
                    </IndexRow>
                  );
                })
              )}
            </IndexList>
            <Pagination
              page={clients.page}
              pageSize={REGISTER_PAGE_SIZE}
              total={clients.total}
              onPageChange={clients.setPage}
            />
          </IndexPane>
          {selected ? (
            <PartyDossier
              kind="client"
              partyId={selected.client_id}
              onEdit={() => setEditing(selected)}
              onChanged={clients.reload}
            />
          ) : (
            <EmptyState
              title={clients.focusMissing ? tr("This client could not be found") : tr("No client selected")}
              hint={clients.focusMissing ? undefined : tr("Choose a client from the list.")}
            />
          )}
        </SplitPane>
      )}
      {editing !== null && (
        <ClientForm
          row={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={async (saved) => {
            // The open 360 re-reads too: its header kept the old name (P-01).
            await readAgain();
            // A new client is the one the operator wants next: its papers
            // and Activate are on its 360. By id: a search may leave it off
            // the list just read (OUT-6, live QA 08/12/2026).
            if (editing === "new" && saved?.client_id) openId(saved.client_id);
          }}
        />
      )}
      <MasterDataSettings
        open={settings}
        onClose={() => setSettings(false)}
        initialSide="CLIENT"
      />
      {showQueue ? (
        <Modal
          open={queueOpen}
          onClose={() => {
            setQueueOpen(false);
            toReview.reload();
            applications.reload();
          }}
          title={tr("To Review")}
          description={
            queueTab === "applications"
              ? tr("Account opening forms companies signed. Open one to approve it, decline it or send it back.")
              : tr("Documents and answers clients sent through their portal. Accept them, or send them back with a reason.")
          }
          size="xl"
        >
          <div className="space-y-4">
            {showApplications && showPortalQueue ? (
              <SectionTabs
                label={tr("To Review")}
                value={queueTab}
                onChange={setQueueTab}
                tabs={[
                  { value: "applications", label: tr("Account Openings"), count: applicationCount || undefined },
                  { value: "portal", label: tr("Sent by Clients"), count: portalCount || undefined },
                ]}
              />
            ) : null}
            {queueTab === "applications" && showApplications ? (
              <ApplicationsList onOpen={openApplication} version={listVersion} />
            ) : (
              <ClientRequestsPanel />
            )}
          </div>
        </Modal>
      ) : null}
      <AccountOpeningFormsModal open={formsOpen} onClose={() => setFormsOpen(false)} />
      <ApplicationReviewModal
        id={applicationId}
        onClose={() => openApplication(null)}
        onDecided={() => {
          setListVersion((n) => n + 1);
          applications.reload();
          clients.reload();
        }}
      />
    </section>
  );
}

export default ClientsPage;
