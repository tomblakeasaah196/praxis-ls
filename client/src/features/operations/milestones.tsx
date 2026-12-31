/**
 * Milestones — a file's stages, and the stages each service opens its files with.
 *
 * Split out of `features/operations/pages.tsx` in Phase 3 (audit F7).
 *
 * The chain itself is `<MilestoneChain>`, shared with the dossier 360°. Two
 * renderings of the same thing had already drifted once — this screen could
 * advance a stage and the 360° could only list it — and the engine's dates
 * (commitment vs forecast, health, attribution) are far too easy to render two
 * different ways. One component, two hosts.
 *
 * THE SERVICES ARE A TAB RATHER THAN THE FOURTH BLOCK DOWN. The chain is ABOUT the
 * selected file, the services are about every file that has not been opened yet;
 * neither is a sub-view of the other. Sibling views of one screen, one URL:
 * `<Tabs>`, not routes, exactly as components/ui/tabs.tsx says.
 */
import * as React from "react";
import { useUrlTab } from "@/lib/use-url-tab";
import { pressTab } from "@/lib/pressed-tab";
import { PageHeader } from "@/components/data-list";
import { PageContainer } from "@/components/layout/page-container";
import { OperationsFilePicker } from "@/components/operations/file-picker";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/states";
import { TabList, TabsContent, TabsRoot, type TabItem } from "@/components/ui/tabs";
import { MilestoneOwnersDialog } from "@/features/masterdata/milestone-owners-dialog";
import { cn } from "@/lib/cn";
import { tr } from "@/lib/i18n";
import { useCan } from "@/lib/route-access";
import { MilestoneChain } from "./milestone-chain";
import { MilestoneResults } from "./milestone-results";
import { QTickets } from "./q-tickets";
import { StagesByService } from "./service-stages";
import { isClosed } from "./use-file-moves";

/** A file as this screen needs it: its client opens the questions on a stage. */
type Picked = { id: string; clientId: string | null; closed: boolean };

const MILESTONE_TABS = ["chain", "results", "services"] as const;
type MilestoneTab = (typeof MILESTONE_TABS)[number];

export function MilestonesPage() {
  // Adding, renaming, switching off and deleting an owner are three grants on
  // the same registry; with none of them there is nothing to do in its window.
  const can = useCan("MOD-31");
  const mayManageOwners = can("create") || can("edit") || can("delete");
  const [file, setFile] = React.useState<Picked | null>(null);
  const [ownersOpen, setOwnersOpen] = React.useState(false);
  const [tab, setTab] = useUrlTab<MilestoneTab>(MILESTONE_TABS, "chain");

  /** Content is rendered by <TabsContent> below rather than carried here, so the
   *  strip can sit in a row of its own. */
  const tabs: TabItem[] = [
    { value: "chain", label: tr("One File") },
    { value: "results", label: tr("Every File") },
    { value: "services", label: tr("Every Service") },
  ];

  return (
    <PageContainer width="wide">
      <PageHeader
        eyebrow={<HubCrumb area="Operations" to="/operations" />}
        title={tr("Milestones")}
        description={tr("How a file is progressing, and the stages each service type opens its files with.")}
        action={
          mayManageOwners && (
            <Button variant="outline" onClick={() => setOwnersOpen(true)}>
              {tr("Milestone Owners")}
            </Button>
          )
        }
      />
      <MilestoneOwnersDialog open={ownersOpen} onClose={() => setOwnersOpen(false)} />
      <HubTabs />

      <TabsRoot
        value={tab}
        onValueChange={(v) => pressTab(tabs, tab, v, () => setTab(v as MilestoneTab))}
        activationMode="manual"
        className="flex min-h-0 flex-1 flex-col"
      >
        {/*
          The picker and the tab strip share one row from `sm` up: one control
          line instead of two stacked bands. They stack on phones, where a select
          and a tab strip side by side would squeeze both.

          The picker is deliberately OUTSIDE the panels: it belongs to the chain
          tab, but pulling it inside would make the row jump as the strip
          re-anchors when the user switches. On the others it is `invisible`,
          which keeps its place and takes it out of the tab order too.
        */}
        <div className="mb-4 flex flex-col gap-3 border-b sm:flex-row sm:items-end sm:justify-between sm:gap-6">
          <TabList label={tr("Milestone views")} tabs={tabs} className="mb-0 border-b-0" />
          <div className={cn("w-full pb-2.5 sm:w-72 sm:pb-2", tab !== "chain" && "invisible")}>
            <OperationsFilePicker
              label={tr("Operations File")}
              placeholder={tr("Choose an operations file…")}
              value={file?.id || null}
              onSelect={(picked, row) => setFile({ id: picked.dossier_id, clientId: row.client_id || null, closed: isClosed(row.status) })}
              onClear={() => setFile(null)}
            />
          </div>
        </div>

        <TabsContent value="chain" className="focus-visible:outline-none">
          {/*
            DESKTOP GETS TWO COLUMNS, and that is the whole vertical-space
            argument on this screen. The chain, the client queries and the
            delay attribution were three full-width blocks stacked down the
            page: on a 2560px display each used about a third of the available
            width and pushed the next one below the fold, so nothing but the
            chain was ever visible at once.

            Below `xl` it collapses back to the single column, because at
            1024-1279px a split would make the chain too narrow to read.
          */}
          <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,7fr)_minmax(0,4fr)]">
            <div className="flex min-w-0 flex-col gap-3">
              {file ? (
                <MilestoneChain key={file.id} dossierId={file.id} clientId={file.clientId} closed={file.closed} />
              ) : (
                <EmptyState
                  title={tr("No operations file chosen")}
                  hint={tr("Choose a file above to see its stages, who owns each one and when it is due.")}
                />
              )}
            </div>
            <div className="flex min-w-0 flex-col gap-8">
              <QTickets dossierId={file?.id} />
            </div>
          </div>
        </TabsContent>

        <TabsContent value="results" className="focus-visible:outline-none">
          <MilestoneResults />
        </TabsContent>

        <TabsContent value="services" className="focus-visible:outline-none">
          <StagesByService />
        </TabsContent>
      </TabsRoot>
    </PageContainer>
  );
}

export default MilestonesPage;
