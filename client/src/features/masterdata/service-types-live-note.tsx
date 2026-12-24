import { Callout } from "@/components/ui/callout";
import { tr } from "@/lib/i18n";
import { serviceTypesReadOnly } from "./service-types-live";

/** Says why the buttons are missing in Test, at the top of each screen that lost them. */
export function ServiceTypesLiveNote({ className }: { className?: string }) {
  if (!serviceTypesReadOnly()) return null;
  return (
    <Callout tone="info" className={className}>
      {tr("Service types are the same in Live and Test, and are changed in Live. Switch to Live to make changes.")}
    </Callout>
  );
}
