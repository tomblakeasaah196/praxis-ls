/** Sales & CRM — one hub, deep-linkable tabs (old /sales/<screen> paths resolve
 *  as sections). */
import { TabbedHub } from "@/components/tabbed-hub";
import { hubTabs } from "@/app/layout/areas";
import { LeadsPage } from "./leads";
import { EnquiriesPage } from "./enquiries";
import { QuotationsPage } from "@/features/commercial/quotations";
import { MarginsPage } from "@/features/commercial/margins";
import { ExtraChargeSimulationsPage } from "@/features/commercial/extra-charge-simulations";
import { SuccessStoriesPage } from "./success-stories";

export function SalesHub() {
  return (
    <TabbedHub
      eyebrow="Sales & CRM"
      basePath="/sales"
      tabs={hubTabs("/sales", {
        leads: LeadsPage,
        enquiries: EnquiriesPage,
        quotations: QuotationsPage,
        margins: MarginsPage,
        "extra-charge-simulation": ExtraChargeSimulationsPage,
        "success-stories": SuccessStoriesPage,
      })}
    />
  );
}
