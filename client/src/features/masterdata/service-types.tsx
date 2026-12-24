/**
 * Service types — the tenant's own service taxonomy, plus everything each one
 * governs (milestone template, applicable financial dictionary lines, the
 * dossiers/invoices classified under it).
 *
 * Master Data hub tab — the taxonomy IS master data (0310_operations.sql:7,
 * "services as DATA, not code"). The backend module lives at
 * `src/modules/operations/service_type/`; its permission is MOD-79 "Master
 * Data: Service Types" (USR-02, see service_type.events.js), and this
 * frontend regrouping puts the screen where the concept belongs.
 *
 * PATTERN. SplitPane list-with-360, same shape as client-360.tsx: search rail
 * on the left, per-service dossier on the right. The dossier is a full 360°
 * rollup (see service-type-dossier.tsx) — a service type without an active
 * milestone template silently yields dossiers with no chain, so the readiness
 * banner at the top of the dossier keeps that trap visible.
 */
import * as React from "react";
import { useRecordParam } from "@/app/layout/nav-trail-context";
import { pageShell } from "@/lib/layout";
import { localName, tr } from "@/lib/i18n";
import { IndexRow } from "@/components/ui/index-row";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Pill } from "@/components/ui/pill";
import { Callout } from "@/components/ui/callout";
import { EmptyState, ErrorState, LoadingRow } from "@/components/ui/states";
import { SplitPane } from "@/components/ui/split-pane";
import { IndexList, IndexPane } from "@/components/ui/index-pane";
import { isDesktopNow } from "@/lib/use-media-query";
import { PageHeader } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { useRefresh, useResource } from "@/lib/use-resource";
import * as api from "@/lib/operations-api";
import { serviceScope } from "@shared";
import { placementLabel } from "@/lib/quote-request-api";
import { ServiceTypeForm } from "./service-type-form";
import { TemplateForm } from "./service-type-template-form";
import { MilestonePolicyForm } from "./milestone-policy-form";
import { ServiceTypeDossier } from "./service-type-dossier";
import { useCan } from "@/lib/route-access";
import { useLiveOnly } from "./service-types-live";
import { ServiceTypesLiveNote } from "./service-types-live-note";

const shell = pageShell.wide;

export function ServiceTypesPage() {
  // A service is added on LIVE and appears in TEST by itself (OPS-01).
  const canAnywhere = useCan("MOD-79");
  const can = useLiveOnly(canAnywhere);
  const [includeInactive, setIncludeInactive] = React.useState(false);
  const list = useResource(
    () => api.listServiceTypes({ includeInactive }),
    [includeInactive],
  );
  // A save refreshes the list AND the open record's dossier (X-03). The forms
  // used to reload the list only, so after Edit the header kept the old name
  // and after a first chain the banner still offered "Publish First Template".
  const refresh = useRefresh();
  const [q, setQ] = React.useState("");
  // `editing` and `templating` open modals over the selected service type.
  // `null` in `editing` means "create new"; `undefined` means "closed" — same
  // three-state convention the entity-360 form uses.
  const [editing, setEditing] = React.useState<
    api.ServiceType | null | undefined
  >(undefined);
  // The service whose chain is being published, with the stages of its live
  // version when it has one (ST-01), so the editor starts from the real chain.
  const [templating, setTemplating] = React.useState<{
    svc: api.ServiceType;
    initial?: api.MilestoneStage[];
  } | null>(null);
  // The ⚙ policy modal: how THIS service schedules, and what it does when its
  // SLA can no longer be met. Falls back to the tenant default when unset.
  // `"every"` is the company's own policy, which every service follows until it
  // has one, and where the company says who is told that work is late.
  const [policyFor, setPolicyFor] = React.useState<api.ServiceType | "every" | null>(
    null,
  );

  const rows = React.useMemo(() => list.data || [], [list.data]);
  // The open record lives in the URL (`?focus=<id>`), so a ⌘K result, a
  // drill-in or the back arrow can land on one (meeting 6, G5).
  const {
    id: focusId,
    openId: selectId,
    close: closeSel,
    preselect,
  } = useRecordParam(rows, (r) => r.service_type_id);
  // The desktop's first-row default stays out of the URL; a pick is a step.
  const [defaultId, setDefaultId] = React.useState<string | null>(null);
  const selId = focusId ?? defaultId;
  const filtered = React.useMemo(() => {
    if (!q) return rows;
    const needle = q.toLowerCase();
    return rows.filter(
      (r) =>
        // Either language: a reader may know the service by the other one.
        [r.name_en, r.name_fr, r.key].some((v) => (v || "").toLowerCase().includes(needle)),
    );
  }, [rows, q]);
  const selected = rows.find((r) => r.service_type_id === selId) || null;
  // Two active services on one card AND one flow would read as ONE chip in a
  // quote request (meeting 6, PR 2) — the wizards fall back to their names, but
  // the tenant should know, and fix it by changing a card or a territory.
  const clashes = React.useMemo(() => {
    const byId = new Map(rows.map((r) => [r.service_type_id, r]));
    return serviceScope.collisions(rows).map((c) => ({
      ...c,
      names: c.ids.map((id) => {
        const r = byId.get(id);
        return r ? localName(r.name_en, r.name_fr) || r.key : id;
      }),
    }));
  }, [rows]);
  React.useEffect(() => {
    // Auto-select the first row once the list arrives, so the split pane is
    // never empty on first paint (matches client-360's behaviour).
    //
    // Against the FILTERED rows, not all of them (X-02): after a search the
    // pane kept the service picked before it, which the rail no longer showed,
    // so the reader saw one service's record beside another's result. When the
    // picked one leaves the results, the first result opens. A record the URL
    // points at is moved with `preselect` (replace, not a new step: nobody
    // navigated).
    //
    // `!selected` rather than `!selId`, because the selected id can stop being
    // in `rows` without being cleared: untick "Show archived" while an archived
    // service is open and the list re-fetches without it. The pane then rendered
    // "No service type selected" over a selId that was still set, and nothing
    // re-selected — the only way out was to click another row.
    //
    // A DESKTOP ONLY. On a phone the record is a full-screen sheet over the
    // list (SplitPane onClose): opening one unasked would cover the list on
    // arrival, and — because closing clears the selection — re-open the sheet
    // the moment the reader closed it.
    if (!filtered.length || !isDesktopNow()) return;
    if (selected && filtered.some((r) => r.service_type_id === selected.service_type_id)) return;
    const first = filtered[0];
    if (focusId) preselect(first);
    else setDefaultId(first.service_type_id);
  }, [filtered, selected, focusId, preselect]);

  return (
    <section className={shell}>
      <PageHeader
        eyebrow={<HubCrumb area="Master Data" to="/master" />}
        title={tr("Service Types")}
        description={tr("The services you sell. Operations files are classified by service type, and each one carries the milestone chain new files start with.")}
        action={
          <div className="flex flex-wrap items-center gap-2">
            {/* A setting, and TEST keeps its own. */}
            {canAnywhere("edit", "MOD-70") && (
              <Button variant="outline" onClick={() => setPolicyFor("every")}>
                {tr("Scheduling Policy")}
              </Button>
            )}
            {can("create") && <Button onClick={() => setEditing(null)}>{tr("New Service Type")}</Button>}
          </div>
        }
      />
      <HubTabs />
      <ServiceTypesLiveNote className="mb-4" />

      {clashes.length ? (
        <Callout tone="warn" title={tr("Quote requests cannot tell these apart")} className="mb-4">
          <ul className="space-y-0.5">
            {clashes.map((c) => (
              <li key={`${c.mode}-${c.flow}`}>
                <span className="font-medium">{placementLabel(c.mode, c.flow)}</span>: {c.names.join(", ")}
              </li>
            ))}
          </ul>
          <p className="mt-1">
            {tr("A client picks a card, then a flow. Services sharing both are offered by name instead. Change the card or the territory of one of them so each has its own place.")}
          </p>
        </Callout>
      ) : null}

      {list.error ? (
        <ErrorState message={list.error} />
      ) : (
        <SplitPane
          storageKey="master.service-types"
          label={tr("Service type list width")}
          defaultSize={280}
          min={220}
          max={480}
          activeKind={tr("Service type")}
          active={!!selected}
          recordKey={selId}
          onClose={() => {
            setDefaultId(null);
            closeSel();
          }}
          sheetTitle={selected ? localName(selected.name_en, selected.name_fr) : null}
        >
          <IndexPane>
            <Input
              placeholder={tr("Search service…")}
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
            <label className="flex items-center gap-2 text-sm text-muted-foreground">
              <input
                type="checkbox"
                checked={includeInactive}
                onChange={(e) => setIncludeInactive(e.target.checked)}
              />
              {tr("Show archived")}
            </label>
            <IndexList>
              {list.loading ? (
                <LoadingRow label={tr("Loading service types…")} />
              ) : filtered.length === 0 ? (
                <div className="px-3 py-4 micro">{tr("No service types.")}</div>
              ) : (
                filtered.map((r) => (
                  <IndexRow
                    key={r.service_type_id}
                    selected={r.service_type_id === selId}
                    onClick={() => selectId(r.service_type_id)}
                    className="flex-col gap-0.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-medium">
                        {localName(r.name_en, r.name_fr)}
                      </span>
                      <div className="flex shrink-0 items-center gap-1">
                        {/* Trap-visible: a service type with no active milestone template silently
                            produces dossiers with no chain (0310_operations.sql:7). Amber pill on the
                            list keeps the fix one click away rather than buried in a tab. */}
                        {r.is_active && !r.has_active_template && (
                          <Pill tone="warn">{tr("No Chain")}</Pill>
                        )}
                        <Pill tone={r.is_active ? "ok" : "mute"}>
                          {r.is_active ? tr("Active") : tr("Archived")}
                        </Pill>
                      </div>
                    </div>
                    <span className="micro">
                      {r.key}
                      {/* The code every operations file of this service ends
                          with. On the row because "which service is an …SM
                          file?" is a question the list should answer. */}
                      {r.ops_reference_code ? <span className="ml-1.5 font-mono opacity-70">·&nbsp;{r.ops_reference_code}</span> : null}
                    </span>
                  </IndexRow>
                ))
              )}
            </IndexList>
          </IndexPane>
          {selected ? (
            <ServiceTypeDossier
              serviceTypeId={selected.service_type_id}
              onEdit={() => setEditing(selected)}
              onPublishTemplate={(initial) => setTemplating({ svc: selected, initial })}
              onEditPolicy={() => setPolicyFor(selected)}
              onChanged={refresh}
            />
          ) : (
            <EmptyState
              title={tr("No service type selected")}
              hint={
                can("create")
                  ? tr("Pick one, or create a new one. A file needs one to carry milestones.")
                  : tr("Pick one. A file needs one to carry milestones.")
              }
            />
          )}
        </SplitPane>
      )}


      {editing !== undefined && (
        <ServiceTypeForm
          row={editing}
          onClose={() => setEditing(undefined)}
          onSaved={refresh}
        />
      )}
      {templating && (
        <TemplateForm
          svc={templating.svc}
          // Start from the LIVE chain (ST-01). Without `initial` the editor
          // opened on the shipped default, so publishing silently reverted a
          // chain the company had changed. Operations · Milestones passes it.
          initial={templating.initial}
          onClose={() => setTemplating(null)}
          onSaved={refresh}
        />
      )}
      {policyFor && (
        <MilestonePolicyForm
          serviceTypeId={policyFor === "every" ? undefined : policyFor.service_type_id}
          serviceTypeName={policyFor === "every" ? undefined : localName(policyFor.name_en, policyFor.name_fr)}
          onClose={() => setPolicyFor(null)}
          onSaved={refresh}
        />
      )}
    </section>
  );
}

export default ServiceTypesPage;
