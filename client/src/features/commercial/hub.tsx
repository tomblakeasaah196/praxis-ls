/** Commercial — one hub, deep-linkable tabs (old /commercial/<screen> paths
 *  resolve as sections). Mirrors FinanceHub / FleetHub. Quotations moved to
 *  Sales & CRM (meeting 6, G6); the simulators stay. Pricing Variance became
 *  Reconciliation's Variance Over Time. */
import { TabbedHub } from "@/components/tabbed-hub";
import { hubTabs } from "@/app/layout/areas";
import { MarginSimulationsPage } from "./margin-simulations";
import { ExtraChargeSimulationsPage } from "./extra-charge-simulations";

export function CommercialHub() {
  return (
    <TabbedHub
      eyebrow="Commercial"
      basePath="/commercial"
      tabs={hubTabs("/commercial", {
        "margin-simulation": MarginSimulationsPage,
        "extra-charge-simulation": ExtraChargeSimulationsPage,
      })}
    />
  );
}
