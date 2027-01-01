/**
 * Sales & CRM: the extra-charge simulator (MOD-28).
 *
 * Two tabs. SIMULATIONS lists what was worked out and saved: a row opens one on
 * its own page, and New Simulation opens an empty one
 * (`extra-charge-simulation-360.tsx`). RATES is what everything is counted from,
 * red until a port or a shipping line has its own.
 */
import * as React from "react";
import { useNavigate } from "react-router-dom";
import { PageHeader, type Column } from "@/components/data-list";
import { PageContainer } from "@/components/layout/page-container";
import { ListPage } from "@/components/list-page";
import { StateTiles } from "@/components/state-tiles";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { Button } from "@/components/ui/button";
import { SearchField } from "@/components/ui/search-field";
import { SectionTabs } from "@/components/ui/section-tabs";
import { extraChargeRates, type SavedSimulation } from "@/lib/extra-charges";
import { dateFmt, money, num } from "@/lib/format";
import { tr, trc } from "@/lib/i18n";
import { LIST_PARAMS, useListFilters } from "@/lib/use-list-filters";
import { useRegister } from "@/lib/use-register";
import { useResource } from "@/lib/use-resource";
import { useUrlTab } from "@/lib/use-url-tab";
import { EstimateFlag } from "./extra-charge-estimate";
import { ExtraChargeRates } from "./extra-charge-rates";
import { SIMULATIONS_PATH, simulationName } from "./extra-charge-words";

const EXTRA_CHARGE_TABS = ["simulations", "rates"] as const;
/** The rates are searched by nothing. */
const LEAVES = [...LIST_PARAMS, "made_for"];

const COLUMNS = (): Column<SavedSimulation>[] => [
  { key: "line", label: tr("Shipping Line"), render: (r) => <span className="font-medium">{simulationName(r)}</span> },
  {
    key: "containers",
    label: tr("Containers"),
    className: "text-right",
    render: (r) => <span className="num">{r.result ? num(r.result.box_count) : ""}</span>,
  },
  { key: "leave", label: tr("Leave the Port On"), sort: "gate_out", className: "hidden md:table-cell", render: (r) => <span className="num">{dateFmt(r.gate_out)}</span> },
  { key: "saved", label: tr("Saved On"), sort: "created_at", className: "hidden lg:table-cell", render: (r) => <span className="num">{dateFmt(r.created_at)}</span> },
  {
    key: "total",
    label: tr("Total Before VAT"),
    className: "text-right",
    render: (r) => <span className="num font-semibold">{money(r.total_ht, r.currency)}</span>,
  },
  { key: "flag", label: "", render: (r) => (r.result?.is_estimate ? <EstimateFlag /> : null) },
];

export function ExtraChargeSimulationsPage() {
  const [tab, setTab] = useUrlTab(EXTRA_CHARGE_TABS, "simulations", undefined, LEAVES);
  const navigate = useNavigate();
  const head = {
    eyebrow: <HubCrumb area="Sales & CRM" to="/sales" />,
    title: tr("Extra-charge Simulation"),
    description: tr("What a sea import costs when its containers stay too long at the port or come back late."),
    // @access:open opens the calculator, which answers with `view` alone. Saving is the write, and it asks there.
    action: <Button onClick={() => navigate(`${SIMULATIONS_PATH}/new`)}>{tr("New Simulation")}</Button>,
  };
  const tabs = (
    <>
      <HubTabs />
      <SectionTabs
        className="mt-4"
        label={tr("Extra-charge Simulation")}
        value={tab}
        onChange={setTab}
        tabs={EXTRA_CHARGE_TABS.map((t) => ({ value: t, label: t === "rates" ? trc("Rates", "price") : tr("Simulations") }))}
      />
    </>
  );
  if (tab === "rates") {
    return (
      <PageContainer>
        <PageHeader {...head} />
        {tabs}
        <div className="mt-4">
          <RatesTab />
        </div>
      </PageContainer>
    );
  }
  return <SimulationsTab head={head} tabs={tabs} />;
}

function RatesTab() {
  const rates = useResource(() => extraChargeRates(), []);
  return <ExtraChargeRates rates={rates.data} error={rates.error} onSaved={rates.reload} />;
}

type Head = { eyebrow: React.ReactNode; title: string; description: string; action: React.ReactNode };
function SimulationsTab({ head, tabs }: { head: Head; tabs: React.ReactNode }) {
  const navigate = useNavigate();
  const find = useListFilters(["made_for"]);
  const saved = useRegister<SavedSimulation>("/extra-charge-simulations", find.asked, { opensBy: "-created_at", bringForward: false, pageInAddress: true, pageSize: 25 });
  return (
    <ListPage<SavedSimulation>
      {...head}
      tabs={tabs}
      kpis={
        <StateTiles
          value={find.asked.made_for}
          onPick={(made) => find.set("made_for", made)}
          tiles={[
            { value: "", label: tr("All Simulations"), count: saved.figure("all") },
            { value: "FILE", label: tr("For a File"), count: saved.figure("file") },
            { value: "NO_FILE", label: tr("Without a File"), count: saved.figure("no_file") },
          ]}
        />
      }
      toolbar={<SearchField {...find.search} label={tr("Search simulations")} placeholder={tr("Search by shipping line or file number…")} className="sm:max-w-sm" />}
      {...saved.table}
      columns={COLUMNS()}
      rowKey={(r) => r.extra_charge_simulation_id}
      onRowClick={(r) => navigate(`${SIMULATIONS_PATH}/${r.extra_charge_simulation_id}`)}
      empty={{ title: tr("No simulations saved yet"), hint: tr("The port, the unloading date and the containers are all it needs."), action: head.action }}
      filtered={find.narrowed}
      emptyFiltered={{
        title: tr("No Matching Simulations"),
        action: (
          <Button variant="outline" onClick={find.clear}>
            {tr("Clear Filters")}
          </Button>
        ),
      }}
    />
  );
}
